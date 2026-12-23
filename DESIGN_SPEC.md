# Loupe v2: design spec (single source of truth)

Status: final for build, 2026-12-21. It overrides both research reports wherever they differ (see §1). Classified as a **redesign**. Surface mode: **Operate**, with one moment of **Experience** (the scan reveal).

> **v2.7 replaces parts of this spec.** Where they differ, this block wins. Why: `research/06-design-v27.md`.
> - **No HUD card and no mode switch.** §3.2, §4.2 and §4.4 are history. One shutter, one sheet (`ui/sheet.js`) from scanning to verdict.
> - **Sheet:** peek is measured (it ends after the price and its source), full is 92 %. There is no half stop. Details are folds with the answer in the headline.
> - **Action bar** (`#actbar`): fixed at the bottom of scanning, result, group and error. The dock is only on the camera.
> - **Group** (`ui/group.js`, route `#tray`): numbered boxes on the photo and a linked list. The group keeps running while one piece is open.
> - **Photo framing:** `mnFit()` in `main.js` sizes `#frame` in px on the piece, or on all the pieces.
> - **Brass** = act here or look here. Edges are neutral (`--glass-edge`). The main action uses `--pri`: brass on dark, wine on light.
> - **Theme:** camera always dark. Sheet and bar are dark in Auto and Dark, light when Light is chosen.
> - **Type:** body 16, supporting 15, smallest label 14.

## 0. Identity in one line
**A jeweller's loupe at a flea-market stall: smoked-wine glass and brass hairlines over the live camera. A brass reticle locks onto the piece and becomes the frame for the pinned checks. The verdict lands as one stamped word.**

Kept from v1: wine `#4A0F1C`, brass `#C9A24A`, DM Serif Display for names and the verdict, Inter for everything else, light and dark themes.

## 1. Conflicts resolved
| Topic | R1 (UX) | R2 (tech) | Decision |
|---|---|---|---|
| Deal maths | net / (1+ROI), BUY ≤ 0.8 × max_pay | margin ≥ 35 % after 15 % cost | **R1 maths** in a new `src/lib/deal.js`, plus R2's rule that BUY needs original_pct ≥ 70 |
| No asking price | "Add price for a verdict" | `UNKNOWN` | `verdict:null`. Still show Pay up to and Open with, plus the prompt "Add the asking price" |
| Low confidence | CAN'T TELL (grey) | `UNKNOWN` | `CANT_TELL`, a 4th state with its own icon, shown when confidence < 0.40 or value_mid is null |
| Red flag | PASS | n/a | Any check with status `fail` gives **PASS**, with the reason "Originality red flag" |
| Confidence type | percentage | `high/medium/low` | Keep the v1 string. Add `confidence_pct` (high 85, medium 60, low 30, unless the model gives a number) |
| Who emits `verdict` | engine | engine | The engine emits 4 stages. **main.js** computes the deal and emits `verdict`, because the deal depends on user settings |
| Builder split | A engines / B camera / C shell | n/a | Owner's split (§9): A shell/UI, B engines+deal+build, C camera/tray/overlays |
| Settings storage | n/a | `loupe.keys.v1` holds everything | Keys stay in `loupe.keys.v1`. Everything else goes in `loupe.settings.v1`, so "Forget keys" never wipes preferences |
| Artifact camera | n/a | "verify" | **Verified: no camera** in the artifact runtime. With `TARGET==='artifact'` the shutter opens `<input type=file accept=image/* capture=environment>` |

Skill conflicts:
- **ui-ux-pro-max vs frontend-design:** ui-ux-pro-max proposed slate/blue with Orbitron/JetBrains Mono. Rejected as an off-subject sci-fi costume, in favour of frontend-design's subject-led wine and brass.
- **All caps:** frontend-design warns against all-caps labels. All labels are sentence case. Only the verdict stamp (BUY, NEGOTIATE, PASS, CAN'T TELL) is uppercase, because it is the product's one word and the owner asked for "BUY".
- **Juice:** could not run (account out of credit, see `design/moodboard/MOODBOARD.md`).

## 2. Tokens
### Colour
The camera screens are always dark (`.cam` scope). Collection and Settings follow the theme.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F7F5F2` | `#120A0C` | app background (v1) |
| `--surface` | `#FFFFFF` | `#1D1114` | sheets, cards |
| `--ink` | `#1D1416` | `#F3ECE6` | text, 16.6:1 and 16.2:1 |
| `--mute` | `#6B5D60` | `#B5A6A2` | secondary text, 5.7:1 and 8.1:1 |
| `--line` | `#E6DFD8` | `#3A2328` | dividers, input borders (with 3:1 input ink `#8C7E80` / `#7A6468`) |
| `--wine` | `#4A0F1C` | `#4A0F1C` | primary buttons, brand header. On-colour `#F3ECE6`, 13:1 |
| `--brass` | `#C9A24A` | `#C9A24A` | reticle, focus ring, shutter ring. Ink on it `#2A1A05`, 7:1 |
| `--brass-ink` | `#8A6A1F` | `#E0BD68` | brass text and links, 4.6:1 and 10.5:1 |
| `--glass` | n/a | `rgb(26 13 16 / .72)` + `backdrop-filter: blur(16px) saturate(140%)` | HUD, dock and chips. Without backdrop support use `rgb(26 13 16 / .92)` |
| `--glass-edge` | n/a | `rgb(201 162 74 / .35)` | 1px hairline on glass (structure, not depth) |
| `--on-glass` / `--on-glass-mute` | n/a | `#F3ECE6` / `#C9BFC4` | 16:1 and 10.6:1 on the glass base |

**Verdict colours.** Each verdict is always **icon + word + colour**. The filled stamp is identical in both themes. The ink variant is for text on glass.

| Verdict | Fill / text | Ratio | Ink on glass | Icon (Lucide path, inline SVG) |
|---|---|---|---|---|
| BUY | `#1E6B45` / `#FFFFFF` | 6.5:1 | `#8FD9AE` | `circle-check` |
| NEGOTIATE | `#E0A83A` / `#2A1A05` | 7.9:1 | `#F0B45A` | `handshake` |
| PASS | `#A8281E` / `#FFFFFF` | 7.0:1 | `#FF8A7A` | `circle-x` |
| CAN'T TELL | `#5E5660` / `#FFFFFF` | 7.1:1 | `#C9BFC4` | `circle-help` |

Check status uses the same set:
- ok: `check`, BUY ink
- warn: `triangle-alert`, NEGOTIATE ink
- fail: `x`, PASS ink
- unknown: `minus`, CAN'T TELL ink

### Type
DM Serif Display (`--f-display`) and Inter (`--f-ui`). Numbers use `font-variant-numeric: tabular-nums`. Load both with `display=swap`. Fallbacks are Georgia and system-ui.

| Role | Font | Size / line-height / weight |
|---|---|---|
| Verdict stamp | Inter | 24 / 1 / 800, letter-spacing .04em |
| Item name (HUD, sheet) | Display | 28 / 1.05 / 400 (wraps to 2 lines, then ellipsis in the HUD) |
| Screen title | Display | 32 / 1.1 |
| Key number (Pay up to, Resale) | Inter | 28 / 1.1 / 600 |
| HUD metric value | Inter | 20 / 1.2 / 600 |
| Body | Inter | 16 / 1.5 / 400 |
| Meta, labels | Inter | 13 / 1.35 / 500 (never body copy) |

### Space, radius, elevation, layers
- **Space (4-base):** 4, 8, 12, 16, 24, 32, 48. Screen gutter 16 (24 at 960px and up).
- **Radii:** `--r-tag` 8, `--r-row` 12, `--r-card` 20 (an inset of 8 around 12px rows: 12+8 = 20), `--r-sheet` 24 (top corners only), `--r-chip` 999 (only for chips 32-44px high), shutter 50%.
- **Glass shadow:**
  `inset 0 1px 0 rgb(255 255 255/.06), 0 2px 6px rgb(0 0 0/.25), 0 8px 24px rgb(0 0 0/.35)`
- **App card shadow (light):** add `border: 1px solid transparent`.
  `0 0 0 1px oklch(0 0 0/.06), 0 1px 2px oklch(0 0 0/.06), 0 4px 12px oklch(0 0 0/.05)`
- **App card shadow (dark):** use `--line` borders instead of shadows.
- **Images:** outline `1px` inset `-1px`, `oklch(0 0 0/.1)` in light and `oklch(1 0 0/.1)` in dark.
- **Z-layers:**

  | Layer | z |
  |---|---|
  | video / still | 0 |
  | overlay (pins, tags) | 10 |
  | reticle | 20 |
  | HUD | 30 |
  | dock | 40 |
  | sheet | 50 |
  | toast | 60 |
  | dialog | 70 |

- **Focus:** `outline: 3px solid var(--brass); outline-offset: 2px` everywhere, including on glass.
- **Hover:** hover styles only inside `@media (hover:hover)`. Add `-webkit-tap-highlight-color: transparent` on custom-pressed controls, with `:active` set to `scale(.97)` over 100 ms.
- **Icons:** stroke 2px with 600-weight text, 1.75px beside 400 text. One family (Lucide paths), `currentColor`.

## 3. Signature graphics
1. **Reticle.** Four brass corner brackets: 2px stroke, 24px arms, inset 12 % of the stage, radius 4 on the bend.
   - Idle: breathes (scale 1 to 1.03, 1.2 s).
   - On capture: snaps to `item_box` in 220 ms.
   - While scanning: a 1px brass scan line sweeps once per 1.6 s inside the brackets.
   - It stays on the still as the frame for the pins.
2. **HUD glass card** (top, inset 12, radius 20, max height 34 % of the viewport).
   - Row 1: name in Display, with origin and era under it in `--on-glass-mute`.
   - Row 2: a 4-cell metric strip: Asking / Original / Condition / Resale. Every cell reserves its height and shows a 1px brass shimmer bar until it fills.
   - Row 3: the verdict stamp, full width, 56px.
   - Rows never reflow.
3. **Pinned check markers.** 24px circles holding the check's number, with a 2px ring in the status ink and a status icon badge (12px) at the bottom right. Each sits at the top-left of its `box_2d`. The region outline is 1.5px dashed in the status ink. The sheet list uses the same numbers. Tapping a pin scrolls the sheet to that row, and the reverse also works.
4. **Tray tags.**
   - Default: 28px chip (`--glass` with an `--on-glass` number) at the top-left of each item box, which is drawn as a 1px `--glass-edge` outline.
   - Best item: brass fill with `#2A1A05` text, a 2px brass box and a flag chip "Check this one" pinned above it.
   - Low-confidence items: a dashed outline.
5. **Price tag on the object.** A small brass tag shape (a rectangle with a notched left end and a 4px punched hole) anchored to the right edge of `item_box`, reading "≈ $220" (resale mid). It is hidden when value_mid is null.
6. **Range bar.**
   - Track: 8px high, radius 4, in `--line`.
   - Brass segment from low to high.
   - Ink tick (3×16) at mid.
   - Verdict-coloured diamond at the **asking price**. A label shows when ask is outside the range ("Asking $5, below range").
   - Labels show low/high under the ends. Used in the sheet and in collection rows.

## 4. Information architecture and screens
Camera (home) → Scanning → Result sheet. Tray is a mode of Camera. Collection and Settings are reached from the dock. Max 3 levels deep, and Back always returns to the live camera.

Routes are hash-based for screenshots and deep links: `#camera`, `#tray`, `#result`, `#collection`, `#settings`. Add `?demo=1` for demo mode.

### 4.1 Camera / Home (390)
```
┌──────────────────────────────┐
│[● Loupe · Watch ▾]    [⚙]    │ top bar on glass, 44px (mode chip opens a menu)
│                              │
│      ┌─            ─┐        │  live video, full bleed
│                              │  reticle (breathing)
│      └─            ─┘        │
│   Point at one piece and tap │  hint on glass, 13px
├──────────────────────────────┤
│ Asking  [$|        ]  [Tray] │ price field 44px + Single/Tray toggle
│ [▣ Photos]   (◉ 72)   [▤ 3]  │ gallery · shutter · collection (count)
└──────────────────────────────┘ dock on glass, safe-area padded
```
- The mode menu offers Watch, Banknote, Coin and Not sure (the v1 modes).
- The "What you know" notes field is in the sheet's Details, and before a scan through a "+ Note" link in the dock.
- **Artifact:** no video. The stage shows the v1 brass lens circle with "Tap to take a photo", and the shutter opens the capture input.
- **Desktop with no camera:** same lens, labelled "Choose photos".

### 4.2 Scanning (staged)
```
┌──────────────────────────────┐
│┌────────────────────────────┐│ HUD
││Ruhla chronograph           ││ ← identify (~2-4 s)
││East Germany · 1970s        ││
││Asking $5 │Orig 97%│Cond 78%││ ← originality, condition
││Resale ▒▒▒▒                 ││ ← shimmer until resale
│└────────────────────────────┘│
│      ┌①─────────②─┐          │ still photo, reticle locked
│      │   ③   ④   │  [≈$220]  │ pins appear 150 ms apart
│      └────────────┘          │
│  (Checking originality…)     │ status chip on glass, aria-live
├──────────────────────────────┤
│ [Cancel]                     │ dock shrinks to Cancel
└──────────────────────────────┘
```
Chip text runs in order through §5 Stages. When the verdict lands, the HUD's row 3 stamps and the sheet rises to peek.

### 4.3 Result sheet (peek 30 % / half 60 % / full 92 %)
```
peek                         half/full (scrolls)
┌──────────────────────────┐ ┌──────────────────────────┐
│  ────  (grab handle)     │ │ ✓ BUY                    │
│ [✓  BUY               ]  │ │ Pay up to $78 · Open $58 │
│ Pay up to    Resale      │ │ Profit ≈ $140 · ROI 180% │
│ $78          $200–240    │ │ "Mention the worn crown" │
│ Estimate, not an apprai… │ │ Range ═══◆══|══════      │
└──────────────────────────┘ │ ▸ How we got $78 (fees,  │
                             │   shipping, target ROI)  │
                             │ Originality ①…④ list     │
                             │ Condition: grade, notes  │
                             │ Identify: maker, ref,    │
                             │   year, confidence       │
                             │ Prices: dealer/private/  │
                             │   retail                 │
                             │ Value drivers · Checks   │
                             │ Where to sell · Photos   │
                             │   to add · Sources       │
                             │ What you know (notes)    │
                             │ [Save] [Scan another]    │
                             │ [Report wrong ID] [Share]│
                             └──────────────────────────┘
```
- The camera still stays visible above the sheet at peek and half.
- **No ask:** the stamp area shows "Add the asking price for a verdict" with an inline price field. Pay up to still shows.
- Sources are links. `price_basis:'model_estimate'` shows the badge "Model estimate, no live prices".
- The sheet has `overscroll-behavior: contain`. Snaps happen by drag or by tapping the handle. The handle is a button ("Expand details" / "Collapse") for keyboard users.

### 4.4 Tray scan
```
┌──────────────────────────────┐
│[Market scan · 6 items / 1 ▾] │ top pill (summary)
│  ┌1┐    ┌2┐   ┌3┐            │
│  └─┘  ┏━━━━━━┓ └─┘           │
│  ┌4┐  ┃ 5 ★  ┃  ┌6┐          │ 5 = best: brass tag + box
│  └─┘  ┗━━━━━━┛  └─┘          │ "Check this one" flag above
│       [Check this one]       │
├──────────────────────────────┤
│ 5 · Seiko 5 · est $40–60   › │ peek list, best first
│ 2 · Poljot · est $25–35    › │ 44px rows, number matches tag
└──────────────────────────────┘
```
Tapping a tag or a row crops that box and runs the single-item flow (§4.2) with the crop. "Back to tray" returns to the tray without rescanning.

### 4.5 Collection (keeps every v1 feature)
```
┌──────────────────────────────┐
│ ‹ Camera   Collection        │
│ Total value $1,240           │ mid values, in the selected currency
│ 7 pieces · 3 to buy          │
│ ┌────┐ Ruhla chronograph     │ thumbnail 56px (data URL)
│ │img │ ✓ BUY · Asked $5      │
│ └────┘ $200–240   [Remove]   │
│ … rows …                     │
│ Empty: "Nothing saved yet.   │
│ Scan a piece and tap Save."  │
│ [Open camera]                │
└──────────────────────────────┘
```
- Desktop: a grid of `minmax(240px,1fr)`.
- Rows open the saved result in the sheet.
- Remove has an Undo toast lasting 5 s.
- Storage: `db` in the artifact, localStorage on Pages.

### 4.6 Settings
```
┌──────────────────────────────┐
│ ‹ Camera   Settings          │
│ Engine  (•) Demo ( ) Gemini  │ radio list, 44px rows
│         ( ) OpenRouter       │ artifact: Claude only, read-only
│ Gemini key [••••••] [Test]   │ shown for the chosen engine
│ ✓ Key works · gemini-3.8-fl… │ test result line
│ Model [dropdown]             │
│ Live prices (paid) [toggle]  │ OpenRouter only
│ Free requests left today: 42 │ OpenRouter /key
│ [Forget keys]                │
│ Stays in this browser only…  │
│ ── Deal assumptions ──       │
│ Sell on [eBay ▾] Fee 15 %    │ editable, "Fees checked 21 Dec 2026"
│ Shipping $8  Target ROI 50 % │
│ ── Market ──                 │
│ Currency [USD▾] Market [US▾] │
│ Theme (Auto/Light/Dark)      │
│ ── Session ──                │
│ 4 scans · first answer 2.8 s │
│ verdict 11 s · 75 % priced   │
│ BUY 2 · NEG 1 · PASS 1       │
└──────────────────────────────┘
```

### 4.7 States
Each state appears inline on the stage or in the sheet. None is a full-screen error.

| State | Where | Content |
|---|---|---|
| First run | stage hint and one dock chip | "Point at one piece and tap. No key? Try the demo." [Try demo] |
| Permission denied | stage | lens circle: "Camera is off for this site." [Choose photos] [Try demo] plus a one-line fix |
| No camera / insecure | stage | "No camera found." [Choose photos] |
| Artifact | stage | lens: "Tap to take a photo" (capture input) |
| No key | dock toast | "Add a key in Settings, or use the demo." [Settings] |
| 429 | HUD row 3 | "Free limit reached. Try again in 40 s." with a live countdown, then [Retry] enables |
| 401 bad key | Settings line | "Key rejected. Check it and test again." |
| 402 | sheet | "Live prices need credits. Showing a model estimate." |
| CORS / network | HUD | "Couldn't reach the engine. Check your connection." [Retry] [Use demo] |
| Bad output | HUD | "The answer came back incomplete." [Retry]. Partial rows stay |
| Empty tray | pill | "No pieces found. Move closer and try again." |

### 4.8 Desktop (≥ 960)
```
┌───────────────────────────────────────┬──────────────────┐
│ top bar                               │                  │
│        stage (video / still, 4:3)     │ Result panel     │
│        HUD over top-left, 420 wide    │ 400px, always    │
│                                       │ "full" sheet     │
├───────────────────────────────────────┤ content,         │
│ dock (centred, max 640)               │ scrolls          │
└───────────────────────────────────────┴──────────────────┘
```
Collection and Settings use a centred 720 column.

## 5. Copy rules and microcopy
Rules:
- Use sentence case, plain verbs, the second person, no exclamation marks and no apologies.
- Errors say the problem and then the fix.
- Every price shows its range or a ≈.
- Show the currency symbol from the user's setting.
- Write "Estimate, not an appraisal" under every verdict.

| Key | Text |
|---|---|
| Brand | Loupe |
| Pages title | Loupe: flea-market deal scanner |
| Hint | Point at one piece and tap |
| Tray hint | Fit the whole tray in the frame |
| Shutter label | Scan |
| Price field | Asking price |
| Stages | Looking closely… · Checking originality… · Grading condition… · Finding resale prices… · Working out your deal… |
| Verdict stamp | BUY · NEGOTIATE · PASS · CAN'T TELL |
| BUY line | Pay up to {max} |
| NEGOTIATE line | Open at {open}, walk away above {max} |
| PASS line | Asking is above what it's worth to flip |
| PASS (red flag) | Originality red flag: {check label} |
| CAN'T TELL line | Not sure enough to price. {photo_to_add} |
| No ask | Add the asking price for a verdict |
| Deal row | How we got {max} |
| Basis badge | Model estimate, no live prices |
| Disclaimer | Estimate, not an appraisal. Check sold listings before big buys. |
| Buttons | Save · Saved · Scan another · Report wrong ID · Share verdict · Back to tray · Retry · Use demo |
| Toasts | Saved to collection · Removed. [Undo] · Thanks, noted for next time |
| Key note | Stays in this browser only. Anyone using this device can read it. |
| Demo badge | Demo, sample results |

## 6. Motion
The easing is `cubic-bezier(.2,.8,.2,1)`, with no bounce. Exits run at about 70 % of the enter time.

| Moment | Spec |
|---|---|
| Shutter | 120 ms white blink at 0.6 opacity, plus `vibrate(10)` |
| Reticle idle | scale 1 to 1.03, 1.2 s, alternate |
| Reticle lock | 220 ms to item_box |
| Status chip text | 200 ms crossfade |
| HUD row fill | 250 ms slide-up 8px + fade (height reserved) |
| Check pins | 150 ms stagger, scale .8 to 1 |
| Verdict stamp | 180 ms scale .96 to 1 + fade, `vibrate([8,40,8])` |
| Sheet snap | 300 ms `cubic-bezier(.32,.72,0,1)`. It follows the finger while dragging |
| Toast | 200 in / 140 out |

**Reduced motion:** no breathing, scan line or slides. Every change becomes a 120 ms opacity fade, the sheet jumps between snaps, and haptics stay on. Stop the video stream when the tab is hidden.

## 7. Demo mode
Demo is the default when no engine is ready. It also runs with `?demo=1`. A "Demo" badge sits in the top bar. There is no network.

Photos: four public-domain or CC images in `src/assets/demo/`, sourced and credited by Builder B in the README. Each item's facts must match its photo. The Ruhla figures come from the Astra demo. Coin and note values must come from real sold-listing ranges that B looks up. If B can't source them, it marks them "illustrative" in the data.

| Item | Ask | Expected verdict |
|---|---|---|
| Ruhla chronograph, East Germany, 1970s | $5 | BUY (resale $200–240, original 97 %, condition 78 %) |
| 1957 US $1 Silver Certificate | $12 | NEGOTIATE |
| Silver coin (B picks a real one with a known range) | high ask | PASS |
| Tray of 6 watches with boxes | n/a | 1 best match |

Each item's checks are pinned with real `box_2d` values measured on its photo.

Scripted timings after Scan (ms):

| Stage | Time |
|---|---|
| identify | 700 |
| originality | 1300 (4 pins at 150 ms intervals) |
| condition | 1900 |
| resale | 3200 |
| verdict | 3500 |
| Tray boxes | 1200 |

In demo mode, the shutter cycles through the 3 items. Tray mode loads the tray photo.

## 8. Shared API contract (FIXED)
Every file uses plain ES modules with named exports only: no default exports and no `import()`. Top-level names must be unique across all files. `TARGET` (`'artifact'|'pages'`) is a global injected by the build. In dev it falls back to `'pages'`: `globalThis.TARGET ??= 'pages'`.

```js
// lib/util.js (B)
esc(s), fmt(n, cur), clamp(n,a,b), shrink(blob, max=1400) -> Promise<Blob>, toB64(blob) -> Promise<string>,
thumb(blob, 160) -> Promise<dataURL>, extractJson(text) -> object|null, cropBox(blob, box_2d) -> Promise<Blob>,
class LoupeError extends Error {code, retryAfter}   // code: no_key|bad_key|rate_limited|no_credits|cors|network|bad_output|aborted|not_granted

// lib/schema.js (B)
APPRAISAL_SCHEMA, IDENTIFY_SCHEMA, TRAY_SCHEMA
normalize(raw, opts) -> Appraisal  // never throws, missing -> null, clamps boxes 0-1000, drops boxes < 2% of the area
validate(a) -> {ok, errors[]};  originalPct(checks);  boxToPct(box) -> {left,top,width,height} (%)

// lib/deal.js (B)
FEES  // dated 2026-12-21: ebay watch 15%≤1000 / 6.5%≤7500 / 3%; ebay coin+note 13.25%≤7500 / 2.35%; order fee .30 (≤$10) / .40; chrono24 6.5%; catawiki 12.5%
computeDeal(a, assumptions) -> Deal
// basis = low + (mid-low)*conf; net = basis*(1-fee) - shipping - orderFee; max_pay = net/(1+roi); open_with = .75*max_pay
// CANT_TELL if conf<.40 or mid null; PASS if any check fail; ask null -> verdict null;
// BUY if ask ≤ .8*max_pay && conf ≥ .60 && original_pct ≥ 70; NEGOTIATE if ask ≤ 1.4*max_pay; else PASS
// Deal = {verdict:'BUY'|'NEGOTIATE'|'PASS'|'CANT_TELL'|null, basis, net, max_pay, open_with, profit, roi, fee_pct, reasons[], hint}

// lib/prompts.js (B)
identifyPrompt(opts), pricePrompt(identified, opts), trayPrompt(opts)

// lib/settings.js (B)  'loupe.settings.v1' + keys in 'loupe.keys.v1'
loadSettings() -> {engine, model:{gemini,openrouter}, live, currency, market, theme, deal:{platform, fee_pct|null, shipping:8, roi:.5}}
saveSettings(s); loadKeys() -> {gemini?, openrouter?}; saveKeys(k); forgetKeys()

// lib/stats.js (B)
recordScan({t_first, t_verdict, verdict, priced}); sessionStats(); logFeedback(id, note)

// engine/index.js (B)
ENGINES = ['claude','gemini','openrouter','demo']; MODELS
pickEngine(settings) -> Engine   // artifact+window.claude.use -> claude; else saved choice if ready; else demo
engineStatus(id) -> {ready, reason?, limits?:{remaining?}}
// each engine/*.js: createXEngine(settings) -> Engine  (createClaudeEngine, createGeminiEngine, createOpenrouterEngine, createDemoEngine)
// Engine = {id, label, caps:{grounding, boxes}, appraise(images, opts, onStage) -> Promise<Appraisal>,
//           scanTray(image, opts) -> Promise<Tray>, test() -> Promise<{ok, model?, error?}>}
// opts = {kind:'watch'|'banknote'|'coin'|'auto', currency, market, notes, live, signal}
// onStage(stage, partial): 'identify'|'originality'|'condition'|'resale', each once, in order
// engine/demo.js also exports DEMO_ITEMS, DEMO_TRAY

// Appraisal = v1 fields + {confidence_pct, condition_pct, checks:[{label,status,note,box_2d|null,photo}], original_pct,
//   item_box|null, price_basis:'sold_listings'|'model_estimate', ask|null, deal|null, engine, at, id}
// Tray = {items:[{id,label,guess,est_low,est_high,score,box_2d,best,note}], summary, currency, engine, at}

// store.js (A)
initStore() -> Promise<{list(), save(appraisal, thumbDataUrl), remove(id), total(currency), onChange(cb)}>  // ids: crypto.randomUUID()

// ui/camera.js (C)
canLiveCamera() -> boolean   // TARGET!=='artifact' && isSecureContext && mediaDevices
startCamera(videoEl, {onError}) -> Promise<{stop(), capture():Promise<Blob>, torch:{supported, set(on)}, switch()}>
fileFallback(inputEl, cb(blobs))

// ui/overlay.js (C)
createOverlay(stageEl) -> {reticle(state:'idle'|'scanning'|'locked', box?), checks(list, onPick), priceTag(box, text),
                           tray(tray, onPick), focusCheck(i), clear()}

// ui/hud.js (A)
createHud(rootEl) -> {reset(), stage(name, partial), verdict(deal, appraisal), error(err:LoupeError, onRetry)}
// ui/sheet.js (A)
createSheet(rootEl) -> {show(appraisal, deal), showTray(tray, onPick), snap('peek'|'half'|'full'), hide(), onSnap(cb), focusCheck(i)}
// ui/settings.js (A)
renderSettings(rootEl, {onChange})
// ui/collection.js (A)
renderCollection(rootEl, store, {onOpen})
```
### Data contract added in v2.6
```js
// GET /market -> Appraisal.market
{ status: 'ok'|'few'|'none',          // few = matching listings, but no range (low/mid/high are null)
  basis: 'sold'|'asking'|'none', basis_label, matched_by: 'reference'|'caliber'|'model'|'',
  reason: ''|'too_few'|'too_wide'|'none'|'not_specific'|'quota'|'search_failed', message,
  n, found, low, mid, high, currency: 'EUR', min_needed: {sold: 3, asking: 5}, too_wide,
  rejected, rejected_reasons: {shipping, other_model, other_caliber, part, duplicate, outlier, ...: count},
  sources: [{ title, site, url, price, currency, price_eur, kind: 'sold'|'asking', date /* sale day or '' */, match: 'same'|'similar', used }],
  search_links, fx_note, fx?, quota?: {scope: 'month'|'day', resets}, checked_at }

// GET /prices (new parameter: mint=J) -> Appraisal.catalogue, Appraisal.melt
type: { ..., weight, size, thickness, shape, technique, series, ruler, engravers[], edge, currency_name, demonetized, demonetized_on }
mint_status: 'read'|'only'|'unread'|'none', mints: ['D','F']   // unread: the price is that of the largest mintage
melt: null | { value, currency, metal, fineness, fine_grams, weight, spot: {usd_oz, at}, fx: {source, date}, source: {name, url} }
checked_at   // the day Numista was really asked, also for a cached answer

// used-up month: 429 {error: 'catalogue_quota', message} from /candidates and /prices; /market answers 200 with reason 'quota'
// GET /health -> month: {resets, numista: {used, limit}, tavily: {used, limit, off}}

// lib/watchref.js
WATCH_SOURCES  {id: {name, url, licence}}
WATCH_BRANDS   [{id, brand, aliases?, country, facts: [[text, sourceId, onlyIf?]], date: [...], flags: [...], lines?: [[regex, label, sinceYear, sourceId]]}]
WATCH_CALIBERS [{maker, caliber, type, jewels, vph, reserve_h, diameter_mm, years: [from|null, to|null]|null, note, src}]   // null = the page does not say
WATCH_REFS     [{maker, ref, name, caliber, years, text, src}]
watchReference({brand, model, name, ref, caliber, era}) -> null | {brand, caliber, reference, conflicts[], flags[], dating[], facts[], checked}  // each line {text, src: {name, url, licence}}
```
### Data contract added in v2.7: several pieces in one photo
```js
// One shutter tap, no mode to choose. Every engine has all three.
engine.scanAuto(image, opts) -> Promise<{mode:'single'|'multi', items:Item[], more:number}>
//   opts: {kind, currency, notes, signal, onItems(items)}
//   image: one Blob, the full-resolution capture (2560 px). A scan of 2+ photos of the same piece keeps using appraise().
//   onItems: called ONLY for 2+ pieces, always with the full current array (new objects, safe to keep). First call = boxes.
//   more: pieces seen beyond the 20 in the list. On a very full table it is the model's own count: say "about".
//   Ask for a second photo.
//   throws LoupeError like appraise() when the photo itself could not be read (no network, limit, cancelled), or when
//   there are too many pieces to tell apart (code 'bad_output', message says to move closer)
engine.scanItem(item, opts) -> Promise<Item>        // one item on demand: waiting, retry, unsure, or a user tap. Same id and label.
//   opts: {kind, currency, notes, signal, ask?, ask_currency?, confirm?, confirmYear?, year?, photo?, onItem?(item)}
//   confirm / confirmYear: the same dialogs as appraise(); pass them, so a coin with several matches can be settled.
//   year: '2008' after a tap on a year chip. photo: a new close-up Blob that replaces the crop. onItem: status changes.
//   Never throws except LoupeError 'aborted': any other failure is the item's status and message.
engine.scanItems(items, opts) -> Promise<Item[]>    // optional shortcut, "Read the rest": all 'waiting' and 'error' items with
//   the fewest calls. Prefer it to calling scanItem in a loop. opts as scanAuto. Returns the full array.
engine.appraise([image], {...opts, seed})           // seed = item.seed from mode 'single': skips the first reading (no extra call)

Item = {
  id, label /* 1-based, reading order */, box_2d /* [ymin,xmin,ymax,xmax] 0-1000 in the photo */,
  kind: 'watch'|'coin'|'banknote'|'unknown',
  status: 'found'|'reading'|'pricing'|'done'|'unsure'|'waiting'|'error',
  name: string|null, crop: Blob|null, analysis: object|null /* what appraise() returns: open it in the result sheet */,
  value: {low, high, currency, basis, source: {name, url}, checked_at} | null,
  message: string|null,                              // plain words, print as is
  // optional
  seed?,                                             // opaque: hand it back, never store it
  wait?: 'read'|'price',                             // with 'waiting': what a tap will do
  group?: string,                                    // same value = same catalogue piece and year ("3 of these")
  value.mid?, value.sample? /* demo only: source.url is null, show "Sample" */,
}
// value.basis: 'catalogue'|'face_value'|'market_sold'|'market_asking'|'asking_listings' (demo: 'sample')
```
How to read it:
- **Boxes**: `box_2d` of an item is on the whole photo. The boxes inside `analysis` (checks, item_box) are on `item.crop`, so open the sheet with the crop as its picture.
- **single**: run today's flow with the full photo and `seed: items[0].seed`. `items` can be empty (nothing recognised): run today's flow without a seed, it says so itself.
- **Found nothing after all**: a box that turns out to be no watch, coin or note is removed after reading and the labels move up; ids never change, so key the DOM by `id`. If only one piece is left, the mode is 'single'.
- **done** has an analysis. Its value may be null: `message` says why (no sourced price).
- **unsure** means Loupe will not claim it: too small, no catalogue match, several matches, or a date that changes the value. `analysis` may be set (what was read). Offer a closer photo, or `scanItem` with the dialogs.
- **waiting** costs nothing until tapped. Watches: the free web searches are few, so at most 2 new watches are priced by themselves in each photo.
- There is no ranking and no "best" piece: nothing sourced says which one to buy before a price and an asking price are known. Totals: add only items with a value, per currency, and say how many are left out.
- Demo: `scanAuto(blob, {demoId})` with a DEMO_ITEMS id gives 'single'; without it, six watches ending in done, done without price, waiting and unsure. `?fail=item` makes the first one an error.

`main.js` (A) is the only file that imports across areas. It owns routing, state, the dock, toasts, timing for stats, and the call to `computeDeal` before `hud.verdict`.

## 9. Parallel build rules
**At most 2 builders at once.** Nobody edits a file they don't own. If a builder needs a contract change, they ask the lead, who updates §8 first.

| Builder | Owns |
|---|---|
| **A: shell and UI** | `src/index.html`, `src/styles.css`, `src/main.js`, `src/store.js`, `src/ui/hud.js`, `src/ui/sheet.js`, `src/ui/settings.js`, `src/ui/collection.js` |
| **B: engines, deal, build** | `src/lib/*` (util, schema, deal, prompts, settings, stats), `src/engine/*`, `src/assets/demo/*`, `tools/build.mjs`, `tools/check.mjs`, `tools/smoke.mjs` |
| **C: camera and overlays** | `src/ui/camera.js`, `src/ui/overlay.js`, `src/camera.css` |

**Order**
1. **Phase 1: A and B in parallel.**
   - Hour 0: B commits util, schema, deal, settings and `engine/demo.js` (the contract-complete demo) first.
   - A writes `camera.js` and `overlay.js` stubs to the §8 signatures (file input only, plain boxes) and marks them `// STUB: owned by C`.
   - A builds every screen against demo.
2. **Phase 2: C starts when B finishes.** C replaces both stubs and adds `camera.css`. A polishes states and desktop in parallel. A must not touch C's files after hand-off.
3. **Phase 3: lead verify.** One round of screenshots at 390×844 and 1280×800 for each route, light and dark, plus the artifact build. Fix in one batch and confirm once.

**Build order** (B, `tools/build.mjs`):
- JS: util, schema, deal, prompts, settings, stats, then engine/demo, claude, gemini, openrouter, index, then store, camera, overlay, hud, sheet, settings-ui, collection, then main.
- CSS: `styles.css` then `camera.css`.

**Build and verify**
```bash
cd "/Users/fr152071/Documents/Claude Built Apps/Loupe_2026-12-21_1150"
node tools/build.mjs && node tools/check.mjs   # check: no "import ", no AIza/sk-or- strings, both outputs exist
python3 -m http.server 8080 -d docs            # open http://localhost:8080/?demo=1#camera … #tray #result #collection #settings
OPENROUTER_KEY=… GEMINI_KEY=… node tools/smoke.mjs   # optional, keys from env only
```
**Done means:** zero console errors on both builds; all states in §4.7 can be reached (demo has a `?fail=429` switch); the AA contrast in §2 holds; 44px targets; body text 16px; reduced motion verified.
