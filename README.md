# Instructable

Point your phone camera at anything and get live, step-by-step guidance, with the next move highlighted on screen.

**Loop:** camera frame → Gemini (sees the frame, decides the next move, returns boxes and an arrow) → drawn over the live video and spoken aloud → next frame.

## Run on a laptop
```
npx serve .
```
Open http://localhost:3000, tap ⚙, paste your free key from https://aistudio.google.com/apikey, then press Start.

## Run on a phone
Phone browsers only allow the camera over **https**. Pick one:
- **Netlify Drop** (easiest): drag this folder onto https://app.netlify.com/drop and open the https link on your phone.
- **Tunnel**: `npx serve .` on the laptop, then `cloudflared tunnel --url http://localhost:3000`, then open the https URL on the phone.
- Or use the phone as a laptop webcam (DroidCam, Camo, Windows Phone Link) and pick it in ⚙ → Camera.

## How it works
- **Any task:** type a goal ("fold a paper boat", "wire an LED on this breadboard"). The AI looks at the first frame and writes a 3–8 step plan.
- **Presets:** hand-written rubrics in `presets.js` (origami cup included). Use these for the demo, because they're more reliable.
- **Live:** sends a new frame as soon as the previous answer arrives (every ~1.5–3 s). Frames are skipped when nothing has changed, and it slows down automatically on free-tier rate limits (HTTP 429).
- **On screen:** cyan box = the part to move, green box = where it goes, amber box = what's wrong. A moving dashed arrow shows the direction of the move. Boxes glide between updates and dim when they're out of date.
- **Voice:** it only speaks when the advice changes, interrupts for a new mistake, and moves to the next step after confirming the current one is done.

## Tuning
- Faster: model `gemini-flash-lite-latest`, or a lower interval in ⚙. Watch free-tier limits.
- More accurate boxes: `gemini-flash-latest` (the default) or a Pro model.
- Coaching style and highlight rules: `COACH_SYSTEM` in `app.js`.
