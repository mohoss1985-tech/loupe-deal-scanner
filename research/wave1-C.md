# Wave 1, Builder C: camera and overlays

Status 2026-12-21: done. `node tools/build.mjs && node tools/check.mjs` is green (21 modules, 27 checks). No contract change, and main.js needs no new hook.

## Files
| File | What |
|---|---|
| `src/ui/camera.js` | `canLiveCamera`, `startCamera`, `fileFallback` (signatures as in §8) |
| `src/ui/overlay.js` | `createOverlay(stageEl)` → `reticle`, `checks`, `priceTag`, `tray`, `focusCheck`, `clear` (signatures as in §8) |
| `src/camera.css` | reticle, pins, tray tags, flag, price tag, camera tools, reduced motion. Inlined after styles.css by the build |

## Camera (`camera.js`)
- `canLiveCamera()` returns false when TARGET is `'artifact'`, when `window.claude` is present, on an insecure origin, or when there is no `mediaDevices.getUserMedia`. In those cases main shows the v1 lens.
- `startCamera(video, {onError})`:
  - Requests `facingMode:{ideal:'environment'}` at 1920×1080, and retries with `video:true` on OverconstrainedError.
  - Waits until the first frame arrives (8 s timeout gives NotReadableError).
  - On failure it calls `onError(err)` and rejects with the original DOMException, so main's `err.name` mapping (denied / no camera / choose photos) works.
  - If the track ends (permission revoked, webcam unplugged), it stops and calls `onError` with NotReadableError.
- Handle:
  - `capture()`: draws the video frame to a canvas and returns a JPEG Blob (quality .9, longest side ≤ 1400 px).
  - `stop()`: idempotent. Stops the tracks, turns the torch off, clears `srcObject`, removes the tools.
  - `torch:{supported, set(on)}`
  - `switch()`: flips between the rear and front cameras. The front camera is mirrored only in the preview, not in captures.
  - It also stops on `pagehide`. main.js already stops it when the tab is hidden or the route leaves the camera.
  - On iOS, if autoplay is refused, the next tap anywhere resumes `play()`.
- **Camera tools (the lead's request):** `.cam-tools` is a glass column at the top right of the stage, under the top bar.
  - Torch button (`aria-pressed`) only when `track.getCapabilities().torch` exists, which means Android Chrome.
  - Switch-camera button only when `enumerateDevices` finds 2 or more video inputs.
  - Hidden on a still, under the lens and when the video is hidden. Removed when the camera stops.
- `fileFallback(input, cb)`: keeps `cb(File[])`, keeps image files (HEIC included), returns at most 4 and resets `input.value`.

## Overlay (`overlay.js`)
- **Fit:** the layer is fitted to the photo's rendered rect using object-fit maths (cover, contain, scale-down, none or fill read from computed style). It re-runs from a ResizeObserver on the frame and the img, on img `load`, and from a MutationObserver on img `src`/`hidden`. With no still, the layer fills the frame. Positions inside it are % of box_2d (via B's `boxToPct`).
- **Reticle:** 4 brass brackets, 24 px arms, 2 px stroke, radius 4.
  - `idle` breathes (scale 1→1.03, 1.2 s alternate).
  - `scanning` sweeps a 1 px brass line once per 1.6 s.
  - `locked` snaps to `item_box` over 220 ms and keeps sweeping until `priceTag()` is called (the resale stage), with a 12 s safety timeout.
  - Live placement: a 12 % side inset, centred between the top bar and the dock (`--dock-h`), with height capped at 1.2× the width. On a still: a 12 % inset of the photo.
  - Hidden under the v1 lens (`:has`), when there is no video and no still, and on a tray.
- **Pins:** each is a 24 px circle with a 2 px ring in the status ink, showing the check's number (`i+1`, the same number as the sheet row) and a 14 px status badge (✓ / ⚠ / ✕ / –) at the bottom right.
  - The region is drawn as a 1.5 px dashed outline. Pins appear 150 ms apart, scaling from .8 to 1.
  - Overlapping pins are nudged sideways by 26 px.
  - The hit area is 44 px.
  - Checks without a box, or with `photo` not 0, are left to the sheet list only.
  - `focusCheck(i)` fills that pin with brass, gives its region a solid outline, dims the others and plays a ping. Pin and sheet focus work in both directions (verified).
- **Price tag:** a brass tag with a notched end and a punched 4 px hole (clip-path + mask). It always stays on the photo: to the right of `item_box`, or else mirrored to its left, or else tucked inside the box's right edge (lead item 1). Coin and note demos measured inside the layer bounds. It is hidden if the text or the box is missing.
- **Tray:**
  - Each item gets a 28 px numbered glass chip at the top-left of its box. The box has a 1 px glass-edge outline plus a faint dark ring so it reads on light photos.
  - The best item gets a brass chip, a 2 px brass box and a brass "Check this one" flag above it (below it if the box is within 9 % of the top).
  - Items with score < .25 get a dashed outline.
  - Tapping a chip or the flag calls `onPick(item)`.
- **Reduced motion:** no breathing, no sweep and no slides. Everything becomes a 120 ms opacity fade.

## Test notes
- Real Chrome (localhost:8081): `?demo=1#camera`, then scan (Ruhla), `#tray`, then tag 2 (focus scan) and `#result`. Pins, price tag, tray tags and two-way focus all work. **Zero console errors.** The overlay rect matched the img rect to the pixel, and object-fit:contain maths was verified (115×269 in a 150 square gives 64 px wide, centred).
- 390×844 screenshots (headless Edge over CDP with mobile emulation; plain `--window-size` gives a viewport about 500 px wide): `screenshots/C-camera.png`, `C-tray.png`, `C-result.png`, `C-note.png`, `C-coin.png`, `C-camera-denied.png`. Zero exceptions on every run.
- Live getUserMedia path: in headless Edge with camera permission granted, `startCamera` attached a stream (`videoWidth` 1280), unhid the video and added the camera-tools column. **Caution:** Edge ignored `--use-fake-device-for-media-stream` and opened the Mac's real FaceTime camera for that check. I deleted that screenshot unseen and stopped running live-camera tests. The torch was not testable (no Android device).

## Open issues / for the lead and A
1. **Lens is an oval at 390×844** in `C-camera-denied.png` (A's `.lens`: `width:min(74vw,320px,46dvh)` with `aspect-ratio:1` still renders taller than wide in mobile emulation). This is A's file.
2. The demo crop for the tray's best piece is narrow, so its price tag sits inside the box over the pins. This is B's demo data (`item_box` spans the full crop width).
3. The price tag's drop shadow is clipped by its own clip-path. It is cosmetic.
4. Torch and switch were verified by code review only on real phones. Please test on Android Chrome (torch) and iOS Safari (switch, autoplay resume).
