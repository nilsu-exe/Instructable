// ============================================================
//  Live Co-Pilot — point a camera at anything, get live step-by-step
//  guidance with the next move highlighted on screen.
//
//  Loop:  camera frame -> Gemini (vision + boxes) -> overlay + voice -> repeat
// ============================================================
const $ = (id) => document.getElementById(id);
const LS = { get: (k, d) => localStorage.getItem("lc_" + k) ?? d, set: (k, v) => localStorage.setItem("lc_" + k, v) };

// ---------- settings ----------
const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
$("apiKey").value = LS.get("key", "");
$("model").value = LS.get("model", "gemini-flash-latest");
$("minInterval").value = LS.get("minInterval", "1.5");
$("mirror").checked = LS.get("mirror", String(!isMobile)) === "true";
$("speakOn").checked = LS.get("speak", "true") === "true";
$("apiKey").onchange = () => LS.set("key", $("apiKey").value.trim());
$("model").onchange = () => LS.set("model", $("model").value.trim());
$("minInterval").onchange = () => LS.set("minInterval", $("minInterval").value);
$("mirror").onchange = () => LS.set("mirror", $("mirror").checked);
$("speakOn").onchange = () => LS.set("speak", $("speakOn").checked);
$("btnSettings").onclick = () => $("settings").classList.add("open");
$("btnClose").onclick = () => $("settings").classList.remove("open");
$("settings").onclick = (e) => { if (e.target.id === "settings") $("settings").classList.remove("open"); };

const minIntervalMs = () => Math.max(500, (parseFloat($("minInterval").value) || 1.5) * 1000);

// ---------- state ----------
let plan = null;            // { name, context, steps:[{title,instruction,looks_like,mistakes,image?}] }
let stepIdx = 0;
let live = false;
let busy = false;
let lastFb = null;
let mistakeStreak = 0, completeStreak = 0;
let interval = 1500;        // adaptive: grows on rate limits, shrinks back on success
let lastSendAt = 0, latency = 0;
let wakeLock = null;

// ============================================================
//  PROMPTS
// ============================================================
const COACH_SYSTEM = `You are a live, hands-on coach looking through the user's camera in real time. You see a new frame every couple of seconds.
The user's hands are busy, so your words are read aloud and your highlights are drawn on top of the live video.

FEEDBACK RULES
- do_this: exactly ONE concrete next physical move, as a command, max 12 words. ("Fold the bottom corner up to the top corner.")
- Name parts by what is visible: "the top point", "the red wire", "the corner nearest you". Left/right = as seen in the image.
- avoid_this: if something is wrong or about to go wrong, a short "Don't ..." warning. Else "".
- A mistake that must be undone: do_this starts with "Undo"/"Unfold" and says how to redo it.
- Step finished: step_complete=true, do_this = short praise.
- Can't see (no object, hands covering it, blurry, too far): status "unclear" and tell them how to fix the view.
- Only mark step_complete when the "done" criteria are clearly visible.

HIGHLIGHT RULES (drawn on the video, so be precise)
- highlights: 1-2 boxes on Image 1. kind "target" = the exact part to grab/touch/move next.
  kind "destination" = where it should go. kind "warning" = the part that is wrong.
- box_2d = [ymin, xmin, ymax, xmax], integers normalized 0-1000 relative to Image 1. Keep boxes tight.
- arrow: if the move has a direction (fold, slide, rotate, plug in), give from=[y,x] on the part and to=[y,x] where it goes (0-1000). Leave it out if no motion.
- label: 1-3 words ("this corner", "fold to here", "wrong side").
- If status is "unclear", return empty highlights.`;

const COACH_SCHEMA = {
  type: "OBJECT",
  properties: {
    what_i_see: { type: "STRING" },
    status: { type: "STRING", enum: ["done", "on_track", "mistake", "unclear"] },
    step_complete: { type: "BOOLEAN" },
    confidence: { type: "NUMBER" },
    do_this: { type: "STRING" },
    avoid_this: { type: "STRING" },
    highlights: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          label: { type: "STRING" },
          kind: { type: "STRING", enum: ["target", "destination", "warning"] },
          box_2d: { type: "ARRAY", items: { type: "INTEGER" } },
        },
        required: ["label", "kind", "box_2d"],
      },
    },
    arrow: {
      type: "OBJECT",
      properties: {
        from: { type: "ARRAY", items: { type: "INTEGER" } },
        to: { type: "ARRAY", items: { type: "INTEGER" } },
        label: { type: "STRING" },
      },
      required: ["from", "to", "label"],
    },
  },
  required: ["what_i_see", "status", "step_complete", "confidence", "do_this", "avoid_this", "highlights"],
  propertyOrdering: ["what_i_see", "status", "step_complete", "confidence", "do_this", "avoid_this", "highlights", "arrow"],
};

const PLAN_SYSTEM = `You turn a user's goal into a short plan of physical steps that a camera can verify one by one.
Look at the image to see what they actually have, and adapt the plan to it.
3-8 steps. Each step: short title, a one-sentence instruction (a command), what it visibly looks like when done, and 1-3 common mistakes written as "symptom -> fix".`;

const PLAN_SCHEMA = {
  type: "OBJECT",
  properties: {
    name: { type: "STRING" },
    context: { type: "STRING" },
    steps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          instruction: { type: "STRING" },
          looks_like: { type: "STRING" },
          mistakes: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["title", "instruction", "looks_like", "mistakes"],
      },
    },
  },
  required: ["name", "context", "steps"],
};

function coachPrompt(hasRef) {
  const s = plan.steps[stepIdx], prev = plan.steps[stepIdx - 1], next = plan.steps[stepIdx + 1];
  return [
    `TASK: ${plan.name}. ${plan.context || ""}`,
    `CURRENT STEP ${stepIdx + 1}/${plan.steps.length}: "${s.title}"`,
    `Instruction: ${s.instruction}`,
    `Done looks like: ${s.looks_like}`,
    `Common mistakes:\n${(s.mistakes || []).map((m) => "- " + m).join("\n")}`,
    prev ? `Previous step (should already be done): ${prev.looks_like}` : "",
    next ? `Next step: ${next.instruction}` : "This is the final step.",
    lastFb ? `Your last instruction was: "${lastFb.do_this}" — check if they did it; don't repeat yourself word for word if they're mid-move.` : "",
    mistakeStreak >= 2 ? "They keep struggling: break it into the very first tiny move and highlight exactly where to put their fingers." : "",
    `Image 1 = LIVE camera frame (all coordinates refer to it).${hasRef ? " Image 2 = REFERENCE of this step done." : ""}`,
  ].filter(Boolean).join("\n");
}

// ============================================================
//  CAMERA + RENDER (video and overlay share one canvas = one coordinate system)
// ============================================================
const video = $("video");
const view = $("view");
const vctx = view.getContext("2d");
const snap = document.createElement("canvas");
const tiny = document.createElement("canvas");
tiny.width = 64; tiny.height = 48;
const tctx = tiny.getContext("2d", { willReadFrequently: true });

async function startCamera(deviceId) {
  if (video.srcObject) video.srcObject.getTracks().forEach((t) => t.stop());
  const v = { width: { ideal: 1280 }, height: { ideal: 720 } };
  if (deviceId) v.deviceId = { exact: deviceId }; else v.facingMode = { ideal: "environment" }; // phone: back camera
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: v, audio: false });
    await video.play();
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    const cur = video.srcObject.getVideoTracks()[0].getSettings().deviceId;
    $("camera").innerHTML = devs.map((d, i) => `<option value="${d.deviceId}" ${d.deviceId === cur ? "selected" : ""}>${d.label || "Camera " + (i + 1)}</option>`).join("");
  } catch (e) {
    if (deviceId) return startCamera();
    toast("Camera blocked: " + e.message + "<br>Open over https:// or http://localhost and allow the camera.");
  }
}
$("camera").onchange = (e) => { LS.set("cam", e.target.value); startCamera(e.target.value); };

function drawFrame(ctx, w, h) {
  ctx.save();
  if ($("mirror").checked) { ctx.translate(w, 0); ctx.scale(-1, 1); }
  ctx.drawImage(video, 0, 0, w, h);
  ctx.restore();
}

function render(t) {
  if (video.videoWidth) {
    if (view.width !== video.videoWidth || view.height !== video.videoHeight) {
      view.width = video.videoWidth; view.height = video.videoHeight;
    }
    drawFrame(vctx, view.width, view.height);
    drawOverlay(vctx, view.width, view.height, t);
  }
  requestAnimationFrame(render);
}

function captureJpeg() {
  const w = 768, h = Math.round((w * video.videoHeight) / video.videoWidth) || 432;
  snap.width = w; snap.height = h;
  drawFrame(snap.getContext("2d"), w, h); // same transform as the screen -> boxes line up
  return snap.toDataURL("image/jpeg", 0.75).split(",")[1];
}

function refB64() {
  const img = $("ref");
  if (img.hidden || !img.naturalWidth) return null;
  try {
    const c = document.createElement("canvas"), s = Math.min(1, 512 / img.naturalWidth);
    c.width = img.naturalWidth * s; c.height = img.naturalHeight * s;
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.75).split(",")[1];
  } catch { return null; }
}

// ============================================================
//  OVERLAY — animated boxes + arrow for the next move
// ============================================================
const KIND_COLOR = { target: "#22d3ee", destination: "#22c55e", warning: "#f59e0b" };
let boxes = [];     // {cur:[y0,x0,y1,x1], tgt:[...], label, kind}
let arrow = null;   // {cur:[fy,fx,ty,tx], tgt:[...], label}
let overlayAt = 0;
const c1000 = (n) => Math.max(0, Math.min(1000, Number(n) || 0));

function setOverlay(fb) {
  const hs = (fb.highlights || []).filter((h) => Array.isArray(h.box_2d) && h.box_2d.length === 4).slice(0, 3);
  boxes = hs.map((h, i) => {
    let [y0, x0, y1, x1] = h.box_2d.map(c1000);
    const t = [Math.min(y0, y1), Math.min(x0, x1), Math.max(y0, y1), Math.max(x0, x1)];
    const prev = boxes[i];
    return { cur: prev ? prev.cur : t.slice(), tgt: t, label: h.label || "", kind: KIND_COLOR[h.kind] ? h.kind : "target" };
  });
  const a = fb.arrow;
  if (a && a.from?.length === 2 && a.to?.length === 2) {
    const t = [...a.from, ...a.to].map(c1000);
    arrow = { cur: arrow ? arrow.cur : t.slice(), tgt: t, label: a.label || "" };
  } else arrow = null;
  overlayAt = Date.now();
}
function clearOverlay() { boxes = []; arrow = null; }

function drawOverlay(ctx, W, H, t) {
  if (!boxes.length && !arrow) return;
  const age = Date.now() - overlayAt;
  const fade = Math.max(0.3, Math.min(1, 1 - (age - 5000) / 5000)); // dims when stale
  const pulse = 0.65 + 0.35 * Math.sin(t / 220);
  const sx = W / 1000, sy = H / 1000, lw = Math.max(3, W / 220);
  const font = Math.max(14, Math.round(W / 42));

  for (const b of boxes) {
    for (let k = 0; k < 4; k++) b.cur[k] += (b.tgt[k] - b.cur[k]) * 0.2; // smooth glide
    const [y0, x0, y1, x1] = b.cur;
    const x = x0 * sx, y = y0 * sy, w = (x1 - x0) * sx, h = (y1 - y0) * sy;
    const col = KIND_COLOR[b.kind];
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.shadowColor = col; ctx.shadowBlur = 25 * pulse;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(x, y, w, h, lw * 3) : ctx.rect(x, y, w, h);
    ctx.stroke();
    ctx.globalAlpha = fade * 0.15 * pulse; ctx.fillStyle = col; ctx.fill();
    ctx.globalAlpha = fade; ctx.shadowBlur = 0;
    if (b.label) pillLabel(ctx, b.label, x, y < font * 1.8 ? y + h + font * 1.5 : y - font * 0.5, col, font);
    ctx.restore();
  }

  if (arrow) {
    for (let k = 0; k < 4; k++) arrow.cur[k] += (arrow.tgt[k] - arrow.cur[k]) * 0.2;
    const [fy, fx, ty, tx] = arrow.cur;
    const ax = fx * sx, ay = fy * sy, bx = tx * sx, by = ty * sy;
    const ang = Math.atan2(by - ay, bx - ax), head = lw * 5;
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.strokeStyle = ctx.fillStyle = "#ffffff"; ctx.shadowColor = "#22d3ee"; ctx.shadowBlur = 18;
    ctx.lineWidth = lw * 1.4; ctx.lineCap = "round";
    ctx.setLineDash([lw * 4, lw * 3]); ctx.lineDashOffset = -t / 25; // marching = direction of motion
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx - Math.cos(ang) * head * 0.8, by - Math.sin(ang) * head * 0.8); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(bx, by);
    ctx.lineTo(bx - head * Math.cos(ang - 0.45), by - head * Math.sin(ang - 0.45));
    ctx.lineTo(bx - head * Math.cos(ang + 0.45), by - head * Math.sin(ang + 0.45));
    ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0;
    if (arrow.label) pillLabel(ctx, arrow.label, (ax + bx) / 2, (ay + by) / 2 - font * 0.6, "#ffffff", font);
    ctx.restore();
  }
}

function pillLabel(ctx, text, x, y, col, font) {
  ctx.font = `800 ${font}px system-ui, sans-serif`;
  const w = ctx.measureText(text).width + font, h = font * 1.5;
  x = Math.max(4, Math.min(ctx.canvas.width - w - 4, x));
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y - h + font * 0.35, w, h, h / 2) : ctx.rect(x, y - h + font * 0.35, w, h); ctx.fill();
  ctx.fillStyle = "#06121a"; ctx.fillText(text, x + font / 2, y);
}

// ============================================================
//  GEMINI
// ============================================================
async function gemini(system, parts, schema) {
  const key = $("apiKey").value.trim();
  if (!key) { $("settings").classList.add("open"); throw new Error("Add your free Gemini API key in ⚙ settings."); }
  const model = $("model").value.trim() || "gemini-flash-latest";
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: schema },
    }),
  });
  if (!res.ok) { const e = new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 180)}`); e.status = res.status; throw e; }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
  return JSON.parse(text);
}

async function coachOnce() {
  if (busy || !plan || !video.videoWidth) return;
  busy = true;
  const sentAt = Date.now(), stepAtSend = stepIdx;
  lastSendAt = sentAt; sentTiny = grabTiny();
  try {
    const ref = refB64();
    const parts = [{ text: coachPrompt(!!ref) }, { inline_data: { mime_type: "image/jpeg", data: captureJpeg() } }];
    if (ref) parts.push({ inline_data: { mime_type: "image/jpeg", data: ref } });
    const fb = await gemini(COACH_SYSTEM, parts, COACH_SCHEMA);
    latency = Date.now() - sentAt;
    interval = Math.max(minIntervalMs(), interval * 0.85);
    if (stepIdx !== stepAtSend) return; // user skipped meanwhile -> stale answer
    handleFeedback(fb);
  } catch (e) {
    if (e.status === 429) { interval = Math.min(interval * 2, 15000); log("rate limited, slowing to " + (interval / 1000).toFixed(1) + "s"); }
    else { setStatus("ERROR", "var(--red)"); $("doThis").textContent = e.message; log("error: " + e.message); }
  } finally {
    busy = false;
    updateRate();
  }
}

function handleFeedback(fb) {
  lastFb = fb;
  log(`[${stepIdx + 1}] ${fb.status} ${Math.round((fb.confidence ?? 0) * 100)}% — ${fb.do_this}${fb.avoid_this ? " | " + fb.avoid_this : ""}`);
  if (!fb.step_complete) completeStreak = 0;
  // Advance when clearly done, or "done" twice in a row (avoids one lucky false positive)
  const done = fb.step_complete && ((fb.confidence ?? 1) >= 0.75 || ++completeStreak >= 2);
  if (done) {
    completeStreak = 0;
    if (stepIdx < plan.steps.length - 1) {
      const praise = fb.do_this;
      goToStep(stepIdx + 1, false);
      showFeedback({ status: "done", do_this: plan.steps[stepIdx].instruction, avoid_this: "", what_i_see: fb.what_i_see });
      speak(`${praise} Next: ${plan.steps[stepIdx].instruction}`, true);
    } else {
      clearOverlay();
      showFeedback({ status: "done", do_this: `🎉 Done — ${plan.name}!`, avoid_this: "", what_i_see: fb.what_i_see });
      speak(`${fb.do_this} You finished!`, true);
      stopLive();
    }
    return;
  }
  if (fb.status === "mistake") mistakeStreak++;
  setOverlay(fb);
  showFeedback(fb);
  maybeSpeak(fb);
}

// ============================================================
//  LIVE LOOP — sends a new frame as soon as the last answer is back,
//  but skips frames when nothing changed (saves free-tier quota).
// ============================================================
let prevTiny = null, sentTiny = null, motion = 0;
function grabTiny() {
  if (!video.videoWidth) return null;
  tctx.drawImage(video, 0, 0, 64, 48);
  return tctx.getImageData(0, 0, 64, 48).data;
}
function diff(a, b) {
  if (!a || !b) return 255;
  let s = 0;
  for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return s / (a.length / 4) / 3;
}

setInterval(() => {
  const cur = grabTiny();
  if (!cur) return;
  motion = motion * 0.6 + diff(cur, prevTiny) * 0.4;
  prevTiny = cur;
  if (!live || busy) return;
  const since = Date.now() - lastSendAt;
  const changed = diff(cur, sentTiny);
  const due = since >= interval;
  const worth = changed > 4 || since > 6000 || !lastFb;  // something moved, or heartbeat
  const tooShaky = motion > 30 && since < 4000;           // camera whipping around -> wait a beat
  if (due && worth && !tooShaky) coachOnce();
}, 120);

function updateRate() {
  $("rate").className = "pill" + (live ? " on" : "");
  $("rate").textContent = live ? `LIVE · ${(latency / 1000).toFixed(1)}s · every ${(interval / 1000).toFixed(1)}s` : "paused";
}

async function startLive() {
  live = true; interval = minIntervalMs();
  $("btnStart").textContent = "Stop"; $("btnStart").classList.add("live");
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
  updateRate();
  coachOnce();
}
function stopLive() {
  live = false;
  $("btnStart").textContent = "Start"; $("btnStart").classList.remove("live");
  try { wakeLock?.release(); } catch {} wakeLock = null;
  updateRate();
}

// ============================================================
//  UI + VOICE
// ============================================================
const STATUS = {
  done: ["✓ STEP DONE", "var(--green)"], on_track: ["→ KEEP GOING", "var(--cyan)"],
  mistake: ["✋ FIX THIS", "var(--amber)"], unclear: ["? CAN'T SEE", "var(--grey)"],
};
function setStatus(text, color) { $("status").textContent = text; $("status").style.background = color; $("status").style.color = "#06121a"; }
function showFeedback(fb) {
  const [label, color] = STATUS[fb.status] || STATUS.unclear;
  setStatus(label, color);
  $("doThis").textContent = fb.do_this || "";
  $("avoidThis").textContent = fb.avoid_this ? "⚠ " + fb.avoid_this : "";
  $("seen").textContent = fb.what_i_see ? "I see: " + fb.what_i_see : "";
}
function toast(html, ms = 0) {
  $("toast").innerHTML = html; $("toast").hidden = false;
  if (ms) setTimeout(() => ($("toast").hidden = true), ms);
}
function log(msg) {
  const d = document.createElement("div");
  d.textContent = new Date().toLocaleTimeString() + " " + msg;
  $("log").prepend(d);
}

// Speech: a new frame arrives every ~2s, so only talk when the advice actually changes.
let lastSpoken = { text: "", at: 0, status: "" };
const words = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter((w) => w.length > 2));
function similar(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return false;
  let inter = 0; A.forEach((w) => B.has(w) && inter++);
  return inter / (A.size + B.size - inter) > 0.45;
}
function maybeSpeak(fb) {
  const text = fb.status === "mistake" && fb.avoid_this ? `${fb.avoid_this} ${fb.do_this}` : fb.do_this;
  const since = Date.now() - lastSpoken.at;
  const newMistake = fb.status === "mistake" && lastSpoken.status !== "mistake";
  if (newMistake) return speak(text, true);                    // interrupt for a new mistake
  if (speechSynthesis.speaking) return;                         // let the current sentence finish
  if (fb.status === "unclear" && since < 7000) return;          // don't nag about the view
  if (!similar(text, lastSpoken.text) && since > 2500) return speak(text);
  if (since > 15000) return speak(text);                        // gentle reminder if stuck
}
function speak(text, interrupt = false) {
  if (!$("speakOn").checked || !text) return;
  if (interrupt) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US"; u.rate = 1.05;
  speechSynthesis.speak(u);
  lastSpoken = { text, at: Date.now(), status: lastFb?.status || "" };
}

// ---------- plan / steps ----------
function loadPlan(p) {
  plan = p; goToStep(0, false);
  $("planList").innerHTML = p.steps.map((s) => `<li><b>${s.title}</b> — ${s.instruction}</li>`).join("");
}
function goToStep(i, announce = true) {
  if (!plan) return;
  stepIdx = Math.max(0, Math.min(plan.steps.length - 1, i));
  lastFb = null; mistakeStreak = 0; completeStreak = 0; clearOverlay();
  const s = plan.steps[stepIdx];
  $("stepbar").innerHTML = plan.steps.map((_, k) => `<div class="${k < stepIdx ? "done" : k === stepIdx ? "cur" : ""}"></div>`).join("");
  $("stepTitle").textContent = `${plan.name} · step ${stepIdx + 1}/${plan.steps.length}: ${s.title}`;
  const img = $("ref");
  img.hidden = true;
  if (s.image) { img.onload = () => (img.hidden = false); img.onerror = () => (img.hidden = true); img.src = s.image; }
  if (announce) {
    showFeedback({ status: "on_track", do_this: s.instruction, avoid_this: "", what_i_see: "" });
    speak(`Step ${stepIdx + 1}. ${s.instruction}`, true);
  }
}

// presets dropdown
$("preset").innerHTML = `<option value="">✨ Any task</option>` +
  Object.entries(window.PRESETS || {}).map(([k, p]) => `<option value="${k}">${p.name}</option>`).join("");
$("preset").onchange = () => {
  stopLive();
  const p = window.PRESETS[$("preset").value];
  $("goal").hidden = !!p;
  if (p) loadPlan(structuredClone(p)); else { plan = null; $("stepbar").innerHTML = ""; $("stepTitle").textContent = "Type what you want to do, then Start."; }
};
$("goal").oninput = () => { if (!$("preset").value) plan = null; };

$("btnStart").onclick = async () => {
  speechSynthesis.speak(new SpeechSynthesisUtterance("")); // unlock audio on mobile (needs a tap)
  if (live) return stopLive();
  if (!plan) {
    const goal = $("goal").value.trim();
    if (!goal) { $("goal").focus(); return; }
    if (!video.videoWidth) return toast("Camera not ready yet.", 2000);
    toast("🧠 Planning steps for:<br>" + goal);
    try {
      const p = await gemini(PLAN_SYSTEM, [{ text: `User's goal: "${goal}"` }, { inline_data: { mime_type: "image/jpeg", data: captureJpeg() } }], PLAN_SCHEMA);
      if (!p.steps?.length) throw new Error("No steps returned");
      loadPlan(p);
      $("toast").hidden = true;
    } catch (e) { toast("Couldn't plan: " + e.message, 5000); return; }
  }
  const s = plan.steps[stepIdx];
  showFeedback({ status: "on_track", do_this: s.instruction, avoid_this: "", what_i_see: "" });
  speak(`Step ${stepIdx + 1}. ${s.instruction}`, true);
  startLive();
};

$("btnCheck").onclick = () => { if (!plan) return $("btnStart").click(); coachOnce(); };
$("btnSkip").onclick = () => goToStep(stepIdx + 1);
$("btnBack").onclick = () => goToStep(stepIdx - 1);
$("btnRepeat").onclick = () => speak($("doThis").textContent, true);
$("btnReset").onclick = () => { stopLive(); if (plan) goToStep(0); $("log").innerHTML = ""; $("settings").classList.remove("open"); };
document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT") return;
  if (e.code === "Space") { e.preventDefault(); $("btnStart").click(); }
  if (e.code === "ArrowRight") goToStep(stepIdx + 1);
  if (e.code === "ArrowLeft") goToStep(stepIdx - 1);
  if (e.code === "KeyR") $("btnRepeat").click();
  if (e.code === "KeyC") $("btnCheck").click();
});

// ---------- voice commands ----------
let rec = null;
$("voiceIn").onchange = () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { alert("Voice commands need Chrome or Edge."); $("voiceIn").checked = false; return; }
  if ($("voiceIn").checked) {
    rec = new SR(); rec.continuous = true; rec.lang = "en-US";
    rec.onresult = (ev) => {
      if (speechSynthesis.speaking) return; // ignore our own voice
      const said = ev.results[ev.results.length - 1][0].transcript.toLowerCase();
      if (/\b(next|skip)\b/.test(said)) goToStep(stepIdx + 1);
      else if (/\b(back|previous)\b/.test(said)) goToStep(stepIdx - 1);
      else if (/\b(repeat|again)\b/.test(said)) $("btnRepeat").click();
      else if (/\b(pause|stop)\b/.test(said)) stopLive();
      else if (/\b(start|go|resume)\b/.test(said) && !live && plan) startLive();
      else if (/\b(check|look)\b/.test(said)) coachOnce();
    };
    rec.onend = () => { if ($("voiceIn").checked) try { rec.start(); } catch {} };
    rec.start();
  } else if (rec) { rec.onend = null; rec.stop(); }
};

// ---------- boot ----------
$("preset").onchange();
startCamera(LS.get("cam", undefined));
requestAnimationFrame(render);
