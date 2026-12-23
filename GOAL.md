# Loupe v2: goal

**One line:** a camera-first "is this a good deal?" scanner for vintage watches, coins and banknotes at flea markets. It's like OpenAI's Astra demo, but with a better UX.

## Why (for the README)
1. **Flea-market flipping:** spot underpriced pieces on the spot and decide whether to buy or pass.
2. **AI PM portfolio:** a multimodal AI product built from a viral use case, framed as discovery → decisions.

## Reference: Astra demo (Instagram, @technology, watched 2026-12-21)
- **Tray scan:** the camera points at a whole tray, small tags appear on every item, and one is highlighted with "CHECK THIS ONE". The top pill reads "Astra · Market scan · 6 watches / 1 match".
- **Focus scan:** the user picks the item up and a "Scanning case back…" chip appears. A header card fills in step by step:
  - NAME, origin · era (e.g. "RUHLA CHRONOGRAPH, East Germany · 1970s")
  - ASKING $5 → ORIGINAL 25%→97% (a checklist pinned to parts of the photo: Logo & font ✓, Telemeter scale ✓, Pushers & crown ✓, Sub-dial ✓) → CONDITION 78% → RESALE $200–240 → a big green **BUY** button
- A price tag sits on the object ("≈ $220"). The answer is one glanceable verdict, not a report.

## v1 (keep every feature)
Source: Claude artifact https://claude.ai/artifact/PpFNnFhDxGusSK2VRq4ZXR (single HTML file, saved to `v1/index.html`).
- Modes: watch, banknote, coin, "not sure"
- Currency and market selects, plus a "what you know" notes field
- Up to 4 photos with shrink-to-1400px; camera capture input
- Claude `sample.json` with images, webSearch and complex tier: identification, grade, low/mid/high values, dealer/private/retail prices, value drivers, authenticity checks, where to sell, photos to add, sources
- Collection: save, remove, total, cloud db (`claude.use('db')`) with a localStorage fallback, thumbnails via `assets`
- Tips section and disclaimer; light and dark themes

## v2 must add
- **Camera first:** a live viewfinder (getUserMedia) with tap-to-scan; upload stays as a fallback.
- **Asking price → deal verdict:** BUY / NEGOTIATE / PASS, with margin, max price to pay and a negotiation hint.
- **Astra-style HUD card** that fills in progressively (identify → originality → condition → resale → verdict).
- **Originality checklist** pinned to regions of the photo, with ✓ / ⚠ per check.
- **Tray mode:** one photo of many items, each tagged with a box, and the best deal highlighted.
- **Dual engine** through one adapter:
  - (a) the Claude artifact runtime (`window.claude.use('sample')`)
  - (b) standalone GitHub Pages, where each user pastes their own Gemini API key (stored in localStorage only, never committed), using Gemini vision + Google Search grounding
- Faster time to the first useful answer; stream the stages.

## Done means
- [ ] One codebase builds both an artifact `index.html` and a Pages site (`docs/` or root) with zero console errors
- [ ] Every v1 feature still works
- [ ] All new features above work in demo mode (scripted sample results, no key) and with a real engine
- [ ] Phone-first (390px), plus desktop screenshots of every screen in `screenshots/`
- [ ] New public GitHub repo, README third person and anonymous with "Why it was built", release v2.0.0, Pages demo live
- [ ] Delivery card in `deliveries/`

## Constraints
- 8 GB Mac: max 2 agents at once. Plain HTML/CSS/JS, no heavy build tools (a tiny Node or Python script to bundle is fine).
- Never commit keys. No private data. Estimates are not certified appraisals (keep the disclaimer).
- UI work goes through the `designer` agent with Juice for inspiration, and the `ai-for-pm-course` skill frames decisions.

## v2.6.0: better data for watches and coins

**Goal:** a scan of a watch or coin gives more useful, correct and sourced information than v2.5.0, at no cost.

**Done means**
- [x] Watch prices count only the scanned watch. Evidence: Seiko 7009 and Omega 165.002 regression tests in `tools/check.mjs`
- [x] No range from too few prices (3 dated sales or 5 asking prices); listings are shown one by one instead
- [x] Used and left-out prices are shown. Evidence: `screenshots/v26/seiko-peek.png`
- [x] Sourced facts about makers, movements and references: 31 makers, 62 movements, 3 references, every line with a page. Evidence: `src/lib/watchref.js`, `screenshots/v26/seiko-known.png`
- [x] Silver and gold coins show a metal value with source and day. Evidence: `screenshots/v26/coin-5f-facts.png`
- [x] The mint letter picks the issue; weight, size, mintage and end of legal tender are shown. Evidence: `screenshots/v26/coin-5dm-facts.png`
- [x] Monthly counters for Numista and Tavily, with a clear message when used up. Evidence: 5 tests in `tools/check.mjs`
- [x] Every v2.5 rule still holds (year confirmation, face value, own currency, no "0 $"): the v2.5 tests pass unchanged
- [x] 3 watches and 3 coins run through the new code, before and after: see the delivery card
- [x] Worker deployed, merged and released. Evidence: live smoke, all 30 passed (delivery card)

## v2.7.0: several pieces in one photo

**Goal:** one tap on a table finds every watch, coin and note, and prices each one with the same sourced rules as a single scan. No mode to choose.

**Done means (engine)**
- [x] One piece: the same number of AI calls as v2.6. Evidence: `tools/check.mjs`, "one piece: single, and appraise reuses the reading"
- [x] Up to 20 pieces within 10 AI calls. Evidence: "20 pieces: 8 AI calls"
- [x] No value without a source, no ranking by a model. Evidence: "model estimate is no value", "own-key engines"
- [x] A failure or a limit stays with its piece. Evidence: 6 tests in `tools/check.mjs`
- [x] Found, missed and wrong boxes measured on 7 photos. Evidence: table in `README.md`, `tools/multi-eval.mjs`
- [x] Live smoke test with a local Worker: all 30 passed
- [ ] US silver coins priced in a live run after the last search changes
- [ ] Time of a single scan compared with v2.6 on a phone
- [ ] New screens, Worker deploy, release
