# Wave 1, Builder A: shell and UI screens

Date: 2026-12-21. Direction (from DESIGN_SPEC §0): a jeweller's loupe at a flea-market stall. Smoked-wine glass with brass hairlines over the camera, and one stamped verdict word.

## What I built (A-owned files)
| File | What it does |
|---|---|
| `src/index.html` | The shell: an always-dark `.cam` stage (video, `#frame` with the still, lens, flash), top bar (mode chip and menu, demo badge, settings), pill, HUD, status chip, dock (ask field, note, Single/Tray, Photos, shutter, Collection with count, Cancel, first-run row), `#sheet`, the two pages and toasts. Inline SVG favicon. |
| `src/styles.css` | §2 tokens (light and dark, plus the `.cam` dark scope), glass with a no-backdrop fallback, HUD, stamps, dock, sheet snaps, range bar, check list, tray rows, pages, settings controls, toast, the ≥960 desktop layout (400px panel) and reduced motion. |
| `src/main.js` | Routing (`#camera #tray #result #collection #settings`, pushState for in-app moves), state, the dock, toasts (`loupe:toast` event), the scan flow (staged status chip, HUD fill, overlay calls, `computeDeal` → `hud.verdict` → `sheet.show`), the tray flow (crop then focus scan, Back to tray), stats timing (`recordScan`), save/remove/Undo, Report wrong ID, Share verdict, first run, the no-key toast, and stopping the camera when the tab is hidden. |
| `src/store.js` | `initStore()`: Claude `db` in the artifact (4 s timeout), localStorage `loupe.collection.v2` on Pages, one-time migration of v1 `loupe-items-v1` rows, a retry without the thumbnail when storage is full. Extras beyond §8: `has(id)`, `totals()`, `mode`. |
| `src/ui/hud.js` | `createHud`: the name and origin, the 4-cell metric strip with brass shimmer until each cell fills, and row 3 for the verdict stamp, "Add the asking price", or errors (429 live countdown that then enables Retry; network gives Retry + Use demo; bad key links to Settings). It also exports the shared Lucide icons (`uiIcon`), `uiMoney` (narrow symbol, so "$" not "US$"), `uiVibrate` (only after a user gesture), `VERDICT_META`, `verdictLine`, `rangeText` and `stampHtml`. |
| `src/ui/sheet.js` | `createSheet`: peek/half/full on phones (drag follows the finger, the handle is a button, the body only scrolls at full, `overscroll-behavior: contain`), always full as the desktop panel. Order: verdict, Pay up to and Resale, disclaimer, then ask edit, Open at/Profit/ROI, hint, range bar with the ask diamond, "How we got $X", summary, basis badge, numbered originality list, condition, identification, prices, the 4 v1 lists, sources, notes, and actions. Also `showTray`, `focusCheck`, `setSaved` and `idle`. |
| `src/ui/settings.js` | Engine radio list (`availableEngines()`), key field + Test key + model + OpenRouter live toggle with free requests left, Forget keys, the key note, deal assumptions (platform, fee override, shipping, target return, dated fee note), currency and market (v1 lists), theme, session stats, and an honest "About the estimates". |
| `src/ui/collection.js` | Total in the setting currency (other currencies listed after it), count and "to buy", rows with a 56px thumb, verdict mini-stamp, ask and range, Remove + 5 s Undo, the empty state with Open camera, the v1 photo tips and the footnote disclaimer. v1 asset thumbnails (`/_blob/id`) still render in the artifact. |
| `src/ui/camera.js`, `src/ui/overlay.js` | §8 stubs (`// STUB: owned by C`). C owns them now and I have not touched them since. |

## Screens and states verified (headless Brave over CDP, `docs/` served locally, zero console errors on every run)
Screenshots are in `screenshots/A-*.png`: 390×844 has no suffix, 1280×800 ends in `-desktop`, each in light and dark.
- camera, result (peek), result-half (after Save), tray, collection, collection-empty, settings: each × 2 viewports × 2 themes
- result-negotiate (note), result-pass (coin), result-noask (tray pick, `verdict:null` with the inline ask form), scanning (staged HUD + chip + Cancel)
- states: 429 (countdown), network (Retry + Use demo), permission denied (`?cam=denied`), empty tray, first run, reduced motion (probe: shimmer animation `none`, sheet transition `0s`)
- Check: 27/27 pass. Measured 44px targets on camera and settings (the segmented buttons were raised to 44).

## Skill conflicts and how I settled them
- **Spec (both show the stamp) vs frontend-design "remove one accessory":** the HUD and the peek both show the stamp, as §4.2 and §4.3 require. I cut the repeats around them instead: BUY drops the extra "Pay up to" line at peek, and the Deal row no longer repeats Pay up to.
- **Spec `fmt` vs "show the currency symbol":** B's `fmt` prints "US$" in some locales. A's screens use `uiMoney` (narrowSymbol). I left B's file untouched.

## Open issues
- **Sandbox:** local port binding is blocked, so serving `docs/` and running headless Brave needed the sandbox bypass. The fix is `sandbox.network.allowLocalBinding: true`.
- No Chrome is installed, only Brave, so claude-in-chrome was not used. I opened no tabs in the owner's browser.
- The ROI figure is honest but extreme on $5 asks ("ROI 3421 %"). Consider capping the display at "> 999 %".
- Desktop: the HUD can overlap the photo when the HUD is tall. The frame offsets by the measured `--hud-h`, so the photo gets smaller instead.

## For C (camera + overlay)
- **Stage:** call `createOverlay(#frame)`. During a still, `#frame` has the photo's exact aspect (`--ar`), so `boxToPct` percentages line up. On the camera route `#frame` fills the stage, behind the video (z 1). Put the idle reticle there.
- **Overlay calls from main.js:** `reticle('scanning')` on Scan; `reticle('locked', item_box)` at identify; `checks(list, onPick)` at originality (onPick(i) → sheet.focusCheck + overlay.focusCheck); `priceTag(item_box, '≈ $220')` at resale; `tray(tray, onPick)`; `focusCheck(i)` when a sheet row is tapped; `clear()` on Cancel/Scan another; `reticle('idle')` after errors and when the tray renders.
- **Price tag:** it is clipped at the right edge when the item box touches the frame edge (coin and note demos). Flip it to the left, or inside, when `left + width > ~80 %`.
- **Camera hooks:** main.js calls `canLiveCamera()`, then `startCamera(#video, {onError})`. It expects `capture()` to return a Blob (main shrinks it to 1400) and `stop()` when the tab is hidden or the route leaves the camera. `onError(err)` uses `err.name`: NotAllowedError/SecurityError gives the denied lens; NotFoundError/OverconstrainedError gives "No camera found."; anything else gives "Choose photos". `#video` starts `hidden`. Unhide it, or let main do it (main does this in `mnStartStage`).
- **File inputs:** `fileFallback(#galIn, cb)` stages up to 4 photos; `fileFallback(#capIn, cb)` scans right away (artifact lens and tray). Please keep `cb(File[])` and reset `input.value`.
- **Torch / switch camera:** there is no dock slot yet. If you add buttons, put them in the top bar (right of the demo badge) or tell me, and I'll add the slot to the dock.
- Overlay z-index must stay at 10 (the HUD is at 30, dock 40, sheet 50).
