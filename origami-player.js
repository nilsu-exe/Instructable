/* Origami Player: animated step-by-step folding for the web.
 * Paper is a set of flat polygon layers. Each step folds some layers about a line;
 * the animation rotates them in 3D around that line and projects with light perspective.
 * Diagrams geometry based on traditional models (dog face, heart, whale).
 *
 * Usage:
 *   const p = new OrigamiPlayer(canvasEl);
 *   p.load(OrigamiModels.heart);
 *   p.setStep(0); p.next(); p.prev();
 *   p.onStepChange = (index, step) => {};
 *   OrigamiPlayer.drawState(model, stateIndex, canvasEl)   // static thumbnail (0 = blank paper, n = after step n)
 *   OrigamiPlayer.snapshot(model, stateIndex, size)        // PNG dataURL, e.g. reference image for the AI check
 */
(function (global) {
  'use strict';
  const EPS = 1e-9;

  // ---------- geometry ----------
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const mul = (a, k) => [a[0] * k, a[1] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  const norm = (a) => { const l = Math.hypot(a[0], a[1]); return [a[0] / l, a[1] / l]; };

  function makeLine(p1, p2) { return { p: p1, u: norm(sub(p2, p1)) }; }
  function sideOf(line, pt) { return cross(line.u, sub(pt, line.p)); }
  function reflect(line, pt) {
    const v = sub(pt, line.p), t = dot(v, line.u);
    const foot = add(line.p, mul(line.u, t));
    return sub(mul(foot, 2), pt);
  }
  function area(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) s += cross(pts[i], pts[(i + 1) % pts.length]);
    return s / 2;
  }
  function centroid(pts) {
    let x = 0, y = 0;
    pts.forEach(p => { x += p[0]; y += p[1]; });
    return [x / pts.length, y / pts.length];
  }
  // keep the part of a convex polygon with sign*side >= 0
  function clipPoly(pts, line, sign) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const sa = sign * sideOf(line, a), sb = sign * sideOf(line, b);
      if (sa >= -EPS) out.push(a);
      if ((sa > EPS && sb < -EPS) || (sa < -EPS && sb > EPS)) {
        const t = sa / (sa - sb);
        out.push(add(a, mul(sub(b, a), t)));
      }
    }
    return out;
  }
  function clipSeg(seg, line, sign) {
    const [a, b] = seg;
    const sa = sign * sideOf(line, a), sb = sign * sideOf(line, b);
    if (sa < -EPS && sb < -EPS) return null;
    if (sa >= -EPS && sb >= -EPS) return seg;
    const t = sa / (sa - sb), m = add(a, mul(sub(b, a), t));
    return sa >= -EPS ? [a, m] : [m, b];
  }
  // segment of an infinite line inside a convex polygon
  function lineInPoly(line, pts) {
    const hits = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const sa = sideOf(line, a), sb = sideOf(line, b);
      if (Math.abs(sa) < 1e-7) hits.push(a);
      else if ((sa > 0 && sb < 0) || (sa < 0 && sb > 0)) hits.push(add(a, mul(sub(b, a), sa / (sa - sb))));
    }
    if (hits.length < 2) return null;
    hits.sort((p, q) => dot(sub(p, line.p), line.u) - dot(sub(q, line.p), line.u));
    const s = [hits[0], hits[hits.length - 1]];
    return Math.hypot(...sub(s[1], s[0])) > 1e-6 ? s : null;
  }
  const cloneFace = f => ({ pts: f.pts.map(p => p.slice()), flip: f.flip, z: f.z, creases: f.creases.map(s => s.map(p => p.slice())) });

  // ---------- folding ----------
  function bbox(faces) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    faces.forEach(f => f.pts.forEach(p => {
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
    }));
    return { x0, y0, x1, y1 };
  }

  // Returns {statics, movers, line, dir, result, kind}
  function planStep(faces, step) {
    const kind = step.type;
    if (kind === 'turn') {
      const b = bbox(faces), cx = (b.x0 + b.x1) / 2;
      const line = makeLine([cx, b.y0], [cx, b.y1]);
      const movers = faces.map(cloneFace);
      const zs = faces.map(f => f.z), zmax = Math.max(...zs), zmin = Math.min(...zs);
      const result = faces.map(f => {
        const g = cloneFace(f);
        g.pts = g.pts.map(p => reflect(line, p)).reverse();
        g.creases = g.creases.map(s => s.map(p => reflect(line, p)));
        g.flip = !g.flip; g.z = zmax + zmin - f.z;
        return g;
      });
      return { statics: [], movers, line, dir: 1, result, kind };
    }
    const line = makeLine(step.line[0], step.line[1]);
    const sign = sideOf(line, step.move) > 0 ? 1 : -1;
    // which faces take part
    let part = faces.map(f => clipPoly(f.pts, line, sign).length >= 3 && Math.abs(area(clipPoly(f.pts, line, sign))) > 1e-6);
    if (step.layers === 'top') {
      const zTop = Math.max(...faces.filter((f, i) => part[i]).map(f => f.z));
      part = part.map((v, i) => v && faces[i].z === zTop);
    }
    const statics = [], movers = [];
    faces.forEach((f, i) => {
      if (!part[i]) { statics.push(cloneFace(f)); return; }
      const keep = clipPoly(f.pts, line, -sign), mov = clipPoly(f.pts, line, sign);
      if (keep.length >= 3 && Math.abs(area(keep)) > 1e-6)
        statics.push({ pts: keep, flip: f.flip, z: f.z, creases: f.creases.map(s => clipSeg(s, line, -sign)).filter(Boolean) });
      movers.push({ pts: mov, flip: f.flip, z: f.z, creases: f.creases.map(s => clipSeg(s, line, sign)).filter(Boolean) });
    });
    const valley = kind !== 'mountain';
    let result;
    if (kind === 'crease') {
      result = faces.map(f => {
        const g = cloneFace(f), s = lineInPoly(line, f.pts);
        if (s) g.creases.push(s);
        return g;
      });
    } else {
      const allZ = faces.map(f => f.z), mz = movers.map(m => m.z);
      const zTop = Math.max(...allZ), zBot = Math.min(...allZ), mMax = Math.max(...mz), mMin = Math.min(...mz);
      const moved = movers.map(m => ({
        pts: m.pts.map(p => reflect(line, p)).reverse(),
        flip: !m.flip,
        z: valley ? zTop + 1 + (mMax - m.z) : zBot - 1 - (m.z - mMin),
        creases: m.creases.map(s => s.map(p => reflect(line, p))),
      }));
      result = statics.map(cloneFace).concat(moved);
      // re-number z to small integers (keeps order, keeps ties)
      const uniq = [...new Set(result.map(f => f.z))].sort((a, b) => a - b);
      result.forEach(f => { f.z = uniq.indexOf(f.z); });
    }
    return { statics, movers, line, dir: valley ? 1 : -1, result, kind, sign };
  }

  function buildModel(model) {
    if (model._built) return model._built;
    const square = [[0, 1], [-1, 0], [0, -1], [1, 0]]; // diamond, counter-clockwise
    const start = model.start === 'square' ? [[-0.71, 0.71], [-0.71, -0.71], [0.71, -0.71], [0.71, 0.71]] : square;
    const states = [[{ pts: start, flip: false, z: 0, creases: [] }]];
    const plans = [];
    model.steps.forEach(step => {
      const plan = planStep(states[states.length - 1], step);
      plans.push(plan);
      states.push(plan.result);
    });
    const bs = states.map(bbox);
    const box = { x0: Math.min(...bs.map(b => b.x0)), y0: Math.min(...bs.map(b => b.y0)), x1: Math.max(...bs.map(b => b.x1)), y1: Math.max(...bs.map(b => b.y1)) };
    model._built = { states, plans, box };
    return model._built;
  }

  // ---------- rendering ----------
  const PERSP = 7;
  function rotPoint(plan, p, theta) {
    const line = plan.line, v = sub(p, line.p), t = dot(v, line.u);
    const foot = add(line.p, mul(line.u, t));
    const q = sub(p, foot); // perpendicular part in plane
    const s = Math.hypot(q[0], q[1]);
    if (s < 1e-12) return [p[0], p[1], 0];
    const qn = mul(q, 1 / s);
    const sgn = plan.kind === 'turn' ? Math.sign(cross(line.u, q)) : 1;
    const xy = add(foot, mul(qn, s * Math.cos(theta)));
    return [xy[0], xy[1], plan.dir * sgn * s * Math.sin(theta)];
  }

  function makeView(w, h, box, pad) {
    const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
    const sc = Math.min((w * (1 - 2 * pad)) / bw, (h * (1 - 2 * pad)) / bh);
    const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
    return (x, y, z = 0) => {
      const k = PERSP / (PERSP - z);
      return [w / 2 + (x - cx) * sc * k, h / 2 - (y - cy) * sc * k];
    };
  }

  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const r = Math.round(((n >> 16) & 255) * f), g = Math.round(((n >> 8) & 255) * f), b = Math.round((n & 255) * f);
    return `rgb(${Math.min(255, r)},${Math.min(255, g)},${Math.min(255, b)})`;
  }

  function drawPoly(ctx, pts2, fill, lw) {
    ctx.beginPath();
    pts2.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(40,40,48,0.85)'; ctx.lineWidth = lw; ctx.stroke();
  }
  function drawCreases(ctx, segs2, lw) {
    ctx.save(); ctx.strokeStyle = 'rgba(40,40,48,0.28)'; ctx.lineWidth = lw * 0.8;
    segs2.forEach(s => { ctx.beginPath(); ctx.moveTo(s[0][0], s[0][1]); ctx.lineTo(s[1][0], s[1][1]); ctx.stroke(); });
    ctx.restore();
  }
  function faceColor(model, showBack, light = 1) {
    return shade(showBack ? model.color : (model.paper || '#FBFAF6'), light);
  }

  function drawFaces(ctx, model, faces, V, lw) {
    faces.slice().sort((a, b) => a.z - b.z).forEach(f => {
      drawPoly(ctx, f.pts.map(p => V(p[0], p[1])), faceColor(model, f.flip), lw);
      drawCreases(ctx, f.creases.map(s => s.map(p => V(p[0], p[1]))), lw);
    });
  }

  function drawFrame(ctx, model, plan, theta, V, lw, shadowAmt) {
    const back = plan.dir > 0 ? false : true;
    const statics = plan.statics.slice().sort((a, b) => a.z - b.z);
    const flipped = theta > Math.PI / 2;
    const movers = plan.movers.slice().sort((a, b) => (flipped ? b.z - a.z : a.z - b.z));
    const light = 0.82 + 0.18 * Math.abs(Math.cos(theta));
    const drawMovers = () => {
      movers.forEach(m => {
        const p3 = m.pts.map(p => rotPoint(plan, p, theta));
        const showBack = flipped ? !m.flip : m.flip;
        ctx.save();
        if (shadowAmt > 0 && plan.dir > 0) { ctx.shadowColor = `rgba(0,0,0,${0.22 * shadowAmt})`; ctx.shadowBlur = 14 * shadowAmt; ctx.shadowOffsetY = 4 * shadowAmt; }
        drawPoly(ctx, p3.map(p => V(p[0], p[1], p[2])), faceColor(model, showBack, light), lw);
        ctx.restore();
        drawCreases(ctx, m.creases.map(s => s.map(p => { const r = rotPoint(plan, p, theta); return V(r[0], r[1], r[2]); })), lw);
      });
    };
    const drawStatics = () => statics.forEach(f => {
      drawPoly(ctx, f.pts.map(p => V(p[0], p[1])), faceColor(model, f.flip), lw);
      drawCreases(ctx, f.creases.map(s => s.map(p => V(p[0], p[1]))), lw);
    });
    if (plan.kind === 'turn') { drawMovers(); return; }
    if (back) { drawMovers(); drawStatics(); } else { drawStatics(); drawMovers(); }
  }

  function drawFoldLine(ctx, plan, box, V, alpha, scale) {
    if (plan.kind === 'turn') return;
    const big = Math.max(box.x1 - box.x0, box.y1 - box.y0);
    const c = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
    const t0 = dot(sub(c, plan.line.p), plan.line.u);
    const a = add(plan.line.p, mul(plan.line.u, t0 - big * 0.62)), b = add(plan.line.p, mul(plan.line.u, t0 + big * 0.62));
    const A = V(a[0], a[1]), B = V(b[0], b[1]);
    ctx.save(); ctx.globalAlpha = alpha; ctx.lineWidth = 2.2 * scale;
    if (plan.dir > 0) { ctx.strokeStyle = '#2F6FE4'; ctx.setLineDash([9 * scale, 6 * scale]); }
    else { ctx.strokeStyle = '#D93030'; ctx.setLineDash([10 * scale, 4 * scale, 2 * scale, 4 * scale]); }
    ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke(); ctx.restore();
  }

  function drawArrow(ctx, plan, V, alpha, scale) {
    ctx.save(); ctx.globalAlpha = alpha; ctx.strokeStyle = '#1d1d22'; ctx.fillStyle = '#1d1d22'; ctx.lineWidth = 2.2 * scale;
    if (plan.kind === 'turn') {
      // circular "turn over" arrow under the model
      const all = plan.movers.flatMap(m => m.pts);
      const b = bbox([{ pts: all }]);
      const c = V((b.x0 + b.x1) / 2, b.y0);
      const r = 26 * scale;
      ctx.beginPath(); ctx.ellipse(c[0], c[1] + 18 * scale, r, r * 0.42, 0, Math.PI * 0.15, Math.PI * 1.75); ctx.stroke();
      const ang = Math.PI * 1.75, ex = c[0] + r * Math.cos(ang), ey = c[1] + 18 * scale + r * 0.42 * Math.sin(ang);
      ctx.beginPath(); ctx.moveTo(ex + 8 * scale, ey + 1 * scale); ctx.lineTo(ex - 3 * scale, ey - 6 * scale); ctx.lineTo(ex - 2 * scale, ey + 7 * scale); ctx.closePath(); ctx.fill();
      ctx.restore(); return;
    }
    let tot = 0, cx = 0, cy = 0;
    plan.movers.forEach(m => { const a = Math.abs(area(m.pts)); const c = centroid(m.pts); tot += a; cx += c[0] * a; cy += c[1] * a; });
    if (tot < 1e-9) { ctx.restore(); return; }
    const from = [cx / tot, cy / tot], to = reflect(plan.line, from);
    const fromP = V(from[0], from[1]), toP = V(to[0], to[1]);
    const mid = [(fromP[0] + toP[0]) / 2, (fromP[1] + toP[1]) / 2];
    const d = [toP[0] - fromP[0], toP[1] - fromP[1]], L = Math.hypot(d[0], d[1]);
    if (L < 4) { ctx.restore(); return; }
    const nrm = [-d[1] / L, d[0] / L], bend = L * 0.28;
    const ctrl = [mid[0] + nrm[0] * bend, mid[1] + nrm[1] * bend];
    const sh = 0.12, st = 0.86;
    const q = (t) => [(1 - t) * (1 - t) * fromP[0] + 2 * (1 - t) * t * ctrl[0] + t * t * toP[0], (1 - t) * (1 - t) * fromP[1] + 2 * (1 - t) * t * ctrl[1] + t * t * toP[1]];
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) { const p = q(sh + (st - sh) * i / 24); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }
    ctx.stroke();
    const e = q(st), e2 = q(st - 0.04), ang = Math.atan2(e[1] - e2[1], e[0] - e2[0]), hs = 9 * scale;
    ctx.beginPath(); ctx.moveTo(e[0] + Math.cos(ang) * hs * 0.6, e[1] + Math.sin(ang) * hs * 0.6);
    ctx.lineTo(e[0] + Math.cos(ang + 2.5) * hs, e[1] + Math.sin(ang + 2.5) * hs);
    ctx.lineTo(e[0] + Math.cos(ang - 2.5) * hs, e[1] + Math.sin(ang - 2.5) * hs); ctx.closePath();
    if (plan.dir > 0) ctx.fill(); else { ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke(); }
    ctx.restore();
  }

  function drawGround(ctx, faces, V, scale) {
    const b = bbox(faces), a = V(b.x0, b.y0), c = V(b.x1, b.y0);
    const cx = (a[0] + c[0]) / 2, cy = a[1] + 18 * scale, rx = Math.max(40 * scale, (c[0] - a[0]) * 0.55);
    ctx.save(); ctx.translate(cx, cy); ctx.scale(1, 0.16);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, 'rgba(60,40,20,0.22)'); g.addColorStop(1, 'rgba(60,40,20,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
  function drawGhost(ctx, model, plan, V, lw, alpha) {
    if (plan.kind === 'turn' || alpha <= 0) return;
    ctx.save(); ctx.globalAlpha = 0.38 * alpha;
    plan.movers.forEach(m => {
      const pts = m.pts.map(p => reflect(plan.line, p)).map(p => V(p[0], p[1]));
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
      ctx.fillStyle = faceColor(model, !m.flip, 1.12); ctx.fill();
      ctx.strokeStyle = 'rgba(40,40,48,0.5)'; ctx.lineWidth = lw * 0.7; ctx.setLineDash([4, 4]); ctx.stroke();
    });
    ctx.restore();
  }

  function stepBox(built, i) {
    const a = bbox(built.states[i]), b = bbox(built.states[i + 1]);
    return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
  }

  const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  // timeline (seconds): show line+arrow, fold, hold
  const T_INTRO = 0.9, T_FOLD = 1.5, T_HOLD = 1.3;

  class OrigamiPlayer {
    constructor(canvas, opts = {}) {
      this.canvas = canvas; this.ctx = canvas.getContext('2d');
      this.opts = Object.assign({ background: null, loop: true, speed: 1 }, opts);
      this.model = null; this.step = 0; this.t0 = performance.now(); this.onStepChange = null; this.paused = false;
      this._raf = null; this._loop = this._loop.bind(this);
      this._resize = this._resize.bind(this);
      if (global.ResizeObserver) new ResizeObserver(this._resize).observe(canvas);
      this._resize();
    }
    _resize() {
      const dpr = global.devicePixelRatio || 1, r = this.canvas.getBoundingClientRect();
      const w = Math.max(50, Math.round(r.width * dpr)), h = Math.max(50, Math.round(r.height * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
      this.dpr = dpr;
    }
    load(model) { this.model = model; this.built = buildModel(model); this.setStep(0); if (!this._raf) this._raf = requestAnimationFrame(this._loop); }
    get stepCount() { return this.model ? this.model.steps.length : 0; }
    setStep(i) {
      if (!this.model) return;
      this.step = Math.max(0, Math.min(this.stepCount, i)); // stepCount = "done" view
      this.t0 = performance.now();
      if (this.onStepChange) this.onStepChange(this.step, this.model.steps[this.step] || null);
    }
    next() { this.setStep(this.step + 1); }
    prev() { this.setStep(this.step - 1); }
    replay() { this.t0 = performance.now(); }
    _loop(now) {
      this._raf = requestAnimationFrame(this._loop);
      if (!this.model) return;
      const t = ((now - this.t0) / 1000) * this.opts.speed;
      this.render(t);
    }
    // render step at time t (seconds into this step's loop)
    render(t) {
      const ctx = this.ctx, w = this.canvas.width, h = this.canvas.height, model = this.model, built = this.built;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
      if (this.opts.background) { ctx.fillStyle = this.opts.background; ctx.fillRect(0, 0, w, h); }
      const scale = Math.min(w, h) / 420;
      const lw = 1.6 * scale;
      if (this.step >= this.stepCount) { // finished model
        const faces = built.states[this.stepCount];
        const V = makeView(w, h, bbox(faces), 0.2);
        this.progress = 1;
        drawGround(ctx, faces, V, scale);
        drawFaces(ctx, model, faces, V, lw);
        if (model.decor) model.decor(ctx, V, scale);
        return;
      }
      const plan = built.plans[this.step], box = built.box; // one fixed view per model: no jumps between steps
      const V = makeView(w, h, box, 0.13);
      const total = T_INTRO + T_FOLD + T_HOLD;
      let tt = this.opts.loop ? t % total : Math.min(t, total);
      let theta = 0, lineA = 1, arrowA = 1, shadow = 0;
      if (tt < T_INTRO) { lineA = Math.min(1, tt / 0.35); arrowA = Math.min(1, Math.max(0, (tt - 0.2) / 0.35)); }
      else if (tt < T_INTRO + T_FOLD) {
        const f = ease((tt - T_INTRO) / T_FOLD);
        theta = plan.kind === 'crease' ? Math.PI * Math.sin(Math.PI * f) * 0.98 : Math.PI * f;
        lineA = 1 - f * 0.6; arrowA = Math.max(0, 1 - f * 3); shadow = Math.sin(Math.PI * f);
      } else { theta = plan.kind === 'crease' ? 0 : Math.PI; lineA = 0; arrowA = 0; }
      this.progress = tt / total;
      drawGround(ctx, built.states[this.step], V, scale);
      if (tt >= T_INTRO + T_FOLD) {
        drawFaces(ctx, model, built.states[this.step + 1], V, lw);
        if (this.step + 1 === this.stepCount && model.decor) model.decor(ctx, V, scale);
      } else {
        drawFrame(ctx, model, plan, theta, V, lw, shadow);
      }
      if (tt < T_INTRO + T_FOLD * 0.5) drawGhost(ctx, model, plan, V, lw, tt < T_INTRO ? Math.min(1, tt / 0.5) : 1 - (tt - T_INTRO) / (T_FOLD * 0.5));
      if (lineA > 0) drawFoldLine(ctx, plan, box, V, lineA, scale);
      if (arrowA > 0) drawArrow(ctx, plan, V, arrowA, scale);
    }
    getPaperCanvasRect() {
      if (!this.built) return null;
      const w = this.canvas.width || 400, h = this.canvas.height || 400;
      const faces = this.built.states[Math.min(this.step, this.stepCount)];
      const curBox = bbox(faces);
      const V = makeView(w, h, this.built.box, 0.13);
      const tl = V(curBox.x0, curBox.y1), br = V(curBox.x1, curBox.y0);
      return { x: tl[0], y: tl[1], w: Math.max(1, br[0] - tl[0]), h: Math.max(1, br[1] - tl[1]) };
    }
    getCreaseLine() {
      if (!this.built || this.step >= this.stepCount) return null;
      const plan = this.built.plans[this.step];
      if (!plan || plan.kind === 'turn') return null;
      // Map the crease line relative to the CURRENT folded paper's tight bbox (not the unfolded diamond!)
      const curBox = bbox(this.built.states[this.step]);
      const bw = Math.max(1e-6, curBox.x1 - curBox.x0);
      const bh = Math.max(1e-6, curBox.y1 - curBox.y0);
      const big = Math.max(bw, bh);
      const c = [(curBox.x0 + curBox.x1) / 2, (curBox.y0 + curBox.y1) / 2];
      const t0 = dot(sub(c, plan.line.p), plan.line.u);
      const a = add(plan.line.p, mul(plan.line.u, t0 - big * 0.85));
      const b = add(plan.line.p, mul(plan.line.u, t0 + big * 0.85));
      const toRel = (p) => [(p[0] - curBox.x0) / bw, (curBox.y1 - p[1]) / bh];
      const A = toRel(a), B = toRel(b);
      // Midpoint clamped inside [0.1..0.9] for placing the label pill cleanly on the paper
      const m = add(plan.line.p, mul(plan.line.u, t0));
      const M = toRel(m);
      return {
        x1: A[0], y1: A[1], x2: B[0], y2: B[1],
        mx: Math.max(0.15, Math.min(0.85, M[0])),
        my: Math.max(0.15, Math.min(0.85, M[1])),
        mountain: plan.dir < 0,
        kind: plan.kind,
      };
    }
    destroy() { cancelAnimationFrame(this._raf); this._raf = null; }
  }

  OrigamiPlayer.drawState = function (model, stateIndex, canvas, opts = {}) {
    const built = buildModel(model), faces = built.states[stateIndex];
    const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
    if (opts.background) { ctx.fillStyle = opts.background; ctx.fillRect(0, 0, w, h); }
    const scale = Math.min(w, h) / 420;
    const V = makeView(w, h, bbox(faces), opts.pad != null ? opts.pad : 0.12);
    drawFaces(ctx, model, faces, V, Math.max(1, 1.6 * scale));
    if (stateIndex === model.steps.length && model.decor) model.decor(ctx, V, scale);
  };
  OrigamiPlayer.snapshot = function (model, stateIndex, size = 512) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    OrigamiPlayer.drawState(model, stateIndex, c, { background: '#ffffff' });
    return c.toDataURL('image/png');
  };
  OrigamiPlayer.buildModel = buildModel;

  // ---------- models ----------
  // Coordinates: square sheet as a diamond, corners top (0,1), left (-1,0), bottom (0,-1), right (1,0). y points up.
  // Each step: type valley|mountain|crease|turn, line = two points, move = a point on the side that moves,
  // layers: 'top' to fold only the front layer.
  const s = Math.SQRT1_2, c225 = Math.cos(Math.PI / 8), s225 = Math.sin(Math.PI / 8);
  const dot2 = (ctx, V, x, y, r, scale, fill = '#1d1d22') => { const p = V(x, y); ctx.beginPath(); ctx.arc(p[0], p[1], r * scale, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); };

  const OrigamiModels = {
    dog: {
      id: 'dog', name: 'Köpek yüzü', level: 'Kolay', color: '#E2622F',
      steps: [
        { type: 'valley', line: [[-1, 0], [1, 0]], move: [0, 0.5], title: 'Üçgen yap', text: 'Üst köşeyi alt köşeye katla.', en: 'Fold the top corner down to the bottom corner.' },
        { type: 'valley', line: [[-0.3, 0], [-0.3 - 0.793, -0.609]], move: [-0.9, -0.02], title: 'Sol kulak', text: 'Sol köşeyi aşağı katla: ilk kulak.', en: 'Fold the left corner down for an ear.' },
        { type: 'valley', line: [[0.3, 0], [0.3 + 0.793, -0.609]], move: [0.9, -0.02], title: 'Sağ kulak', text: 'Sağ köşeyi de aynı şekilde aşağı katla.', en: 'Fold the right corner down for the other ear.' },
        { type: 'valley', line: [[-1, -0.75], [1, -0.75]], move: [0, -0.95], layers: 'top', title: 'Burun', text: 'Öndeki alt ucu biraz yukarı katla: burun.', en: 'Fold the front bottom tip up a little for the nose.' },
        { type: 'mountain', line: [[-1, -0.16], [1, -0.16]], move: [0, -0.02], title: 'Kafayı yuvarla', text: 'Üst kenarı arkaya katla. Gözleri ve burnu çiz.', en: 'Fold the top edge behind. Draw the eyes and nose.' },
      ],
      decor(ctx, V, sc) { dot2(ctx, V, -0.2, -0.36, 6, sc); dot2(ctx, V, 0.2, -0.36, 6, sc); dot2(ctx, V, 0, -0.56, 8, sc); },
    },
    heart: {
      id: 'heart', name: 'Kalp', level: 'Kolay', color: '#E0394F',
      steps: [
        { type: 'valley', line: [[-1, 0.5], [1, 0.5]], move: [0, 0.9], title: 'Üst köşe', text: 'Üst köşeyi merkeze katla.', en: 'Fold the top corner down to the centre.' },
        { type: 'valley', line: [[-1, -0.25], [1, -0.25]], move: [0, -0.9], title: 'Alt köşe', text: 'Alt köşeyi üst kenara kadar yukarı katla.', en: 'Fold the bottom corner up to the top edge.' },
        { type: 'valley', line: [[0, -0.25], [-1, 0.75]], move: [-0.8, -0.1], title: 'Sol taraf', text: 'Sol alt kenarı orta çizgiye katla.', en: 'Fold the lower left edge up to the centre line.' },
        { type: 'valley', line: [[0, -0.25], [1, 0.75]], move: [0.8, -0.1], title: 'Sağ taraf', text: 'Sağ alt kenarı orta çizgiye katla.', en: 'Fold the lower right edge up to the centre line.' },
        { type: 'turn', title: 'Ters çevir', text: 'Kağıdı ters çevir.', en: 'Turn over.' },
        { type: 'mountain', line: [[-1, 0.6], [1, 0.6]], move: [0.25, 0.72], title: 'Üst uçlar', text: 'İki üst ucu arkaya katla.', en: 'Fold both top points behind.' },
        { type: 'mountain', line: [[-0.5, -1], [-0.5, 1]], move: [-0.6, 0.36], title: 'Sol yan', text: 'Sol yan ucu arkaya katla.', en: 'Fold the left side point behind.' },
        { type: 'mountain', line: [[0.5, -1], [0.5, 1]], move: [0.6, 0.36], title: 'Sağ yan', text: 'Sağ yan ucu arkaya katla.', en: 'Fold the right side point behind.' },
      ],
    },
    whale: {
      id: 'whale', name: 'Balina', level: 'Orta', color: '#2F78D2',
      steps: [
        { type: 'crease', line: [[-1, 0], [1, 0]], move: [0, -0.5], title: 'Orta çizgi', text: 'Ortadan ikiye katla ve geri aç.', en: 'Fold in half and unfold.' },
        { type: 'valley', line: [[-1, 0], [-1 + c225, s225]], move: [0, 0.9], title: 'Üst kenar', text: 'Sol üst kenarı orta çizgiye katla.', en: 'Fold the upper left edge to the centre line.' },
        { type: 'valley', line: [[-1, 0], [-1 + c225, -s225]], move: [0, -0.9], title: 'Alt kenar', text: 'Sol alt kenarı orta çizgiye katla (uçurtma).', en: 'Fold the lower left edge to the centre line (kite base).' },
        { type: 'valley', line: [[0.73, -1], [0.73, 1]], move: [0.95, 0], title: 'Kafa', text: 'Sağdaki küt ucu içe katla: kafa.', en: 'Fold the blunt right point in for the head.' },
        { type: 'mountain', line: [[-1, 0], [1, 0]], move: [0, -0.3], title: 'İkiye katla', text: 'Ortadan ikiye katla, alt yarı arkaya gitsin.', en: 'Fold in half, the bottom half behind.' },
        { type: 'valley', line: [[0, 0], [-0.939, 0.345]], move: [-0.9, 0.03], title: 'Kuyruk', text: 'Sivri ucu yukarı katla: kuyruk.', en: 'Fold the pointed end up for the tail.' },
      ],
      decor(ctx, V, sc) { dot2(ctx, V, 0.5, 0.14, 5, sc); },
    },
  };

  global.OrigamiPlayer = OrigamiPlayer;
  global.OrigamiModels = OrigamiModels;
})(typeof window !== 'undefined' ? window : globalThis);
