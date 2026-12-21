# Wave 2, UI builder: Loupe v2.1.0

Date: 2026-12-21. Build: `node tools/build.mjs && node tools/check.mjs`: green (61/61). Committed locally, not pushed.

## Direction (one line)
**The stall bench:** brass reticle brackets frame one brass action on the dark camera glass, with the three real sample pieces laid out under it like stock on a bench. The result sheet and the "Which one is it?" picker stay in the same smoked-wine glass world. Light theme now applies only to Collection and Settings.

Skills used: impeccable-lite (Operate surface, production floor), frontend-design (direction, copy), ui-ux-pro-max (searches: modal dialog focus, focus states), better-ui (nested radii 12+6=18 on sample tiles, pure black/white image outlines, hover only under `@media (hover:hover)`, `overscroll-behavior: contain` on the picker and bench). Juice was skipped because the account has no credit.

## Audit fixes (research/04-ux-audit.md)
| # | Status | Where |
|---|---|---|
| P0-1 demo dead end | Fixed. Samples always run on a separate demo engine (`mnDemo()`), so tapping a sample never switches the real engine. In Sample mode with a live camera, the shutter shows "Sample" and scans a sample. The dock strip says why, with a Settings button. Own photos in Sample mode are refused when they are staged, not after Scan. | `src/main.js:113`, `:213`, `mnShutter`, `mnAddFiles` |
| P0-2 v1 lens | Replaced by the bench: brackets, a 40 px glyph, a serif title, one brass action, 3 sample tiles. Variants: Claude page (Take a photo), no camera, camera denied, no camera found, Sample mode. | `src/main.js:174`, `src/styles.css:116` |
| P0-3 duplicate hint and "No key?" | `#hint` always shows `MN_HINT` and is hidden while the bench is on screen. `#firstrun` is filled from JS and depends on the engine. The string "No key" no longer renders anywhere (probe `text:false` on Pages and in the artifact). | `src/index.html:53`, `mnFirstRun` |
| P0-4 version | Settings footer: "Loupe 2.1.0 · GitHub Pages · engine: …", plus `<meta name="version" content="2.1.0">`. `tools/build.mjs` is out of my scope, so the version is a constant (`LOUPE_VERSION`) in `src/ui/settings.js:10` and has to be kept in step with the meta tag. | `src/ui/settings.js:100` |
| P1-1 Watch default | One-time v2.1 migration: a saved `kind: 'watch'` becomes `auto` ("Not sure"), and the chip reads "Type Not sure". `src/lib/settings.js` still defaults to `watch` (out of scope), but main.js overrides it on first boot. | `src/main.js:815` |
| P1-2 ask leak | The auto-filled ask is cleared on `mnGoCamera`, on "Scan another" and before any non-sample scan. Verified: after a sample and then "Scan another", the ask field is empty. | `src/main.js:405`, `:569`, `:617` |
| P1-3 type scale | Dock labels 14/600, Single/Tray 16, ask label 14, ask input 18, hint 15, HUD labels 13, pill 14, badge 14. The probe finds no text under 13 px on any screen. | `src/styles.css` |
| P1-4 empty panel and `.empty` clash | Renamed to `.sheet.is-idle`. The desktop panel now shows "How Loupe works" (3 steps; the step-2 copy depends on the engine), the 3 samples and the last 3 saved pieces. | `src/ui/sheet.js`, `src/main.js:575` |
| P1-5 oval lens | Superseded by the bench. | |
| P1-6 tray flag | A collision check moves the flag below the box. If it collides there too, the flag is dropped, because the brass tag, the pill and the sheet row already mark the best piece. Pill copy: "6 pieces · best: #2". | `src/ui/overlay.js:304`, `src/camera.css` |
| P1-7 basis below the fold | A new basis line sits under the verdict in the peek: "Sample figures, illustrative", "Model estimate, no live prices", "Numista price guide, grade VF", "Everyday circulation coin: worth its face value", "From N eBay asking prices, lowered 15 %" or "No price found yet". | `src/ui/sheet.js:40` |
| P2-1 double stamp | At peek on a phone, the sheet hides its stamp and its "Add asking price" block (the HUD shows them). On desktop the HUD stamp row is hidden. | `src/styles.css` |
| P2-2 white slab | The sheet and the picker use the dark camera tokens. | `src/styles.css:33` |
| P2-3 h1 focus box | `[tabindex="-1"]:focus:not(:focus-visible){outline:none}` | |
| P2-4 toast follows | Toasts are cleared on the way into Collection or Settings. | `mnRoute` |
| P2-5 ROI noise | ROI is hidden above 300 %; the profit figure stays. | `src/ui/sheet.js` |
| P2-6 Try demo while in demo | Covered by the bench variants. | |
| P2-7 ask hit box | A click anywhere on `.askfield` focuses the input. | `src/main.js` |

## Precise engine UI
- **"Which one is it?" picker** (`src/ui/confirm.js`, `src/styles.css:483`):
  - Bottom sheet on phones, centred card on desktop.
  - A compare strip puts your photo beside the selected entry's obverse and reverse at the same scale. A dashed "Pick a match below to compare" shows until a match is picked.
  - Each row has hidden native radios, two 52 px Numista pictures, the title, "issuer, years, type", 5 CSS dots plus the match word, and a custom radio. The picked row gets a brass ring.
  - "None of these" is a dashed row inside the list, labelled "Show what the photo says, with no price".
  - Confirm is sticky at the bottom and disabled until a pick.
  - A "Retake" back control and a tip for close matches or a hidden value.
  - Numista credit (CC BY-NC-SA).
  - Focus is trapped (the radiogroup is one tab stop), Escape aborts, focus returns to the opener, and `body` scroll is locked.
  - The API is unchanged: `confirmCandidates(cands, {clues, photo, signal, hidden})`.
- **Result block** (`preciseHtml`, `src/ui/sheet.js:59`):
  - The catalogue identity with both pictures.
  - A plain "Face value: €0.20" card, with a brass edge when face value rules.
  - The "Price by grade" table: abbreviation, full grade name, price, and a "Your piece" chip on the user's grade.
  - The source line with the Numista link and date.
  - eBay listings when configured; otherwise a dashed note: "eBay price comparisons: coming soon. For now Loupe shows the Numista catalogue price."
  - For face-value coins, the peek shows "Face value, pay no more: €0.20" instead of the meaningless "Pay up to €0", and the "Open at €0" / "How we got €0" rows are hidden.
- **Offline:**
  - Any precise network/CORS failure, or a 404/5xx from the edge, shows "Precise engine offline right now. Try the demo, or Loupe inside Claude." with Retry, Use demo and Settings (`mnPreciseDown`, `src/main.js:105`). The same text appears in the tray pill.
  - Verified on Pages with a real photo against the undeployed Worker URL.
- **After the verdict:** the scan line stops (reticle back to idle when there is no `item_box`), and the leftover HUD shimmer cells turn into "—".

## Localhost-only preview
`?preview=precise` (only on localhost or 127.0.0.1) swaps in a stub engine. It walks the real picker and the real result block with the German 20 cent figures that research/wave2-P.md verified live (2004 D: G–XF €0.20, AU €0.50, UNC €0.80; face €0.20). The coin pictures are drawn SVG placeholders. `&fail=network` gives the offline state. It never runs on Pages or in the artifact. `src/main.js:746`.

## Verification
- Tested in headless Brave/Edge over CDP (`$TMPDIR` script), at 390×844 (touch, DPR 2) and 1280×800, dark and light. No real camera:
  - `getUserMedia` was stubbed to reject, or to return a canvas stream for the live-camera path.
  - Photos were loaded through the file input.
- Zero console errors. No horizontal overflow. No text under 13 px. The only targets under 44 px are inline text links (the WCAG inline exception) and the ask `<input>`, whose whole 44 px field is now clickable.
- Screenshots: `screenshots/v21/before-*` (copied from the audit) and `after-*`. The main ones:
  - `after-m-home-pages-dark` (bench)
  - `after-m-artifact-home`
  - `after-m-demo-livecam` (Sample mode strip and shutter)
  - `after-m-precise-livecam-firstrun`
  - `after-m-picker-preselected`, `after-m-picker-scrolled`
  - `after-m-precise-peek`, `after-m-precise-catalogue`, `after-m-precise-none`
  - `after-m-precise-offline`
  - `after-m-tray`
  - `after-m-settings-version-light`
  - `after-d-home-dark`, `after-d-precise-result`, `after-d-sample-result-light`

## Skill conflicts
- **ui-ux-pro-max (modal must trap focus) vs the plain picker:** I added the focus trap.
- **Audit P0-2 (64 px camera glyph, 48 px button) vs impeccable-lite ("no icon tile above every heading"):** a bare 40 px brass glyph with no tile, and a 52 px brass button.
- **Spec "Demo, sample results" badge vs fit at 390 px:** the badge now reads "Sample mode", matching the dock strip. The "Type" prefix hides under 480 px while the badge shows.

## Open
- `LOUPE_VERSION` and the meta tag are hand-kept until `tools/build.mjs` injects the version (out of my scope).
- Not verified: the real Worker (not deployed), real Numista thumbnails in the picker, a real phone camera, and the WhatsApp in-app browser.
- Other sessions left headless browsers running (Brave on 9333 using this scratchpad, Edge on 9518/9588) and a Python server on 8765. They are not mine, so I left them running.
