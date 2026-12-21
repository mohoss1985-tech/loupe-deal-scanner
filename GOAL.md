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
