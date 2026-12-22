# Loupe: flea-market deal scanner

Camera-first "is this a good deal?" scanner for vintage watches, coins and banknotes: point, enter the asking price, and get BUY, NEGOTIATE or PASS in seconds.

![Loupe result screen](screenshots/C-result.png)

**Live demo (no key needed):** https://mohoss1985-tech.github.io/loupe-deal-scanner/?demo=1

## Why it was built

Loupe started at the flea market. Its author goes there often, and the stalls are full of potentially precious things: old watches, coins, banknotes. Most of the time there is no way to know what a piece is worth, so a good deal walks past, or a bad one gets bought. Loupe was built to close that gap on the spot.

1. **Flea-market flipping.** Spotting underpriced vintage watches, coins and banknotes on the spot and deciding to buy or pass from the asking price, before the seller loses patience.
2. **AI product-management portfolio piece.** A multimodal AI product built from a viral use case (an "Astra"-style scan demo) and redesigned for a better UX.

**Problem.** At a stall the decision window is seconds. Existing reverse-image and marketplace tools return reports, not a decision, and ignore the asking price.
**Discovery.** The viral scan demo showed the right interaction (live camera, items tagged on a tray, a checklist pinned to the object), but a first v1 prototype (form plus photo upload) lost that feel.
**Decisions.** Camera first; asking price as a first-class input; one stamped verdict instead of a report; progressive reveal (identify, originality, condition, resale, verdict); one engine adapter so the same app runs inside a Claude artifact or as a standalone site with the user's own key; demo mode so anyone can try it with no setup. AI level: L2 to L3 (the model reasons over images and search, the user keeps the final decision).
**Metrics.** Time to first useful answer, verdict acceptance, and how often the user changes the asking price after seeing the negotiation hint. See `research/` and `DESIGN_SPEC.md` for the full reasoning.

## Features

- Live camera viewfinder with tap-to-scan; upload as fallback; torch control
- Asking price in, deal verdict out: BUY / NEGOTIATE / PASS, with margin, max price to pay and an opening offer
- HUD card that fills in progressively, originality checklist pinned to regions of the photo
- Tray mode: one photo of many items, each tagged, best deal highlighted
- Modes: watch, banknote, coin, not sure; currency, market and notes
- Collection (saved locally), light and dark themes, demo mode
- Every price says where it comes from: "Source: … ↗" right under the price tag, with the date it was checked (Numista type page for coins and notes; for watches the top 3 web prices, each marked sold or asking, plus "See all N sources")

## Where watch prices come from (v2.4)

Watches have no free catalogue. The Worker's `GET /market` (brand, model, reference, caliber, era, condition) looks for real prices and returns `low / mid / high` in EUR, the `basis` (sold, asking, mixed or guide) and a `sources` list of `{title, url, price, currency, date, kind}`. URLs only ever come from a real search, never from the model:

1. **Gemini + Google Search grounding** (URLs from `groundingMetadata`). Free quota checked 2026-12-22: the free tier has **no** grounding for Gemini 3.x (the pricing page lists free grounding, 500 requests/day, only for gemini-2.5-flash-lite, which is closed to new users); with billing on, Gemini 3 gets 5,000 grounded prompts/month free. The owner's key answers 429, so the Worker switches grounding off for 6 h after a 429 and tries again later on its own.
2. **Tavily search API** (free plan, 1,000 searches/month) if the `TAVILY_API_KEY` secret is set: Gemini (no tools) reads prices out of the result excerpts; a price that is not in its result's text is dropped.
3. Otherwise an honest **"No live prices found"** with ready-made Chrono24, eBay sold and Catawiki searches to check by hand.

Sold prices are used as they are; asking prices are lowered 15 %. The deal maths (pay up to, open with) uses that range and "How we got" names the basis. Results are cached 24 h (6 h when nothing was found). Coins and notes keep Numista as their source; `/market` is not called for them (it would spend AI quota on every scan).

## Engines

| Engine | Where it runs | What you need |
|---|---|---|
| Claude artifact | Inside a Claude artifact (`window.claude`) | Nothing |
| Gemini | Standalone page | Your own Gemini API key (vision + Google Search grounding) |
| OpenRouter free models | Standalone page | Your own OpenRouter key (free vision models; may be busy) |
| Demo | Anywhere | Nothing (`?demo=1`, bundled public-domain photos) |

## Keys and privacy

Keys are pasted in Settings and stored in the browser's `localStorage` only. They are never committed, never sent anywhere except the chosen provider, and can be cleared from Settings.

## Deal maths and assumptions

`src/lib/deal.js` estimates a net sale price from the resale range and confidence, subtracts seller fees and shipping, then divides by (1 + target return) to get the max price to pay; the opening offer is 75% of that.
Fees (checked 2026-12-21, marginal tiers): eBay watches 15% to $1,000, 6.5% to $7,500, 3% above; coins and banknotes 13.25% to $7,500, 2.35% above; plus a per-order fee of $0.30 or $0.40. Chrono24 6.5%. Catawiki 12.5%. Defaults: shipping $8, target return 50%. All are editable. Fee schedules change; verify before relying on them.

## Run locally

```
node tools/build.mjs      # builds docs/index.html and dist/artifact/index.html
node tools/check.mjs      # 27 self-checks
python3 -m http.server -d docs 8080   # then open http://localhost:8080/?demo=1
```
The camera needs HTTPS or localhost.

## Run it on your iPhone

The `ios/` folder holds a native SwiftUI shell (iOS 17+, iPhone, portrait) that opens the live Loupe page full screen, with the camera, photo upload, an offline screen with Retry, and other links opening in Safari. It loads the live page, so it updates by itself.

1. Install Xcode on a Mac and open `ios/Loupe.xcodeproj`.
2. **Signing & Capabilities:** pick your Team (a free Apple ID works) and set a unique bundle ID if `com.mohoss1985.loupe` is taken.
3. Plug in the iPhone, turn on Developer Mode, select it as the run destination, and press ▶.
4. The first time, on the iPhone: **Settings › General › VPN & Device Management**, trust the developer profile. Allow the camera when Loupe asks.

With a free Apple ID, the install lasts 7 days; press ▶ again to renew it.

## Project structure

```
src/            app modules (engine/, lib/, ui/), styles, demo assets
tools/          build.mjs, check.mjs, smoke.mjs
docs/           built GitHub Pages site
dist/artifact/  built single file for Claude artifacts
research/       market, UX and engine research
design/         moodboard
DESIGN_SPEC.md  design spec; GOAL.md goals
screenshots/    curated screenshots
deliveries/     delivery card
ios/            native iPhone app (Xcode project, SwiftUI + WKWebView)
v1/             original prototype
```

## Credits

Demo photos are public domain or CC0 from Wikimedia Commons; see `src/assets/demo/CREDITS.md`. Demo prices are illustrative.

## Disclaimer

Values, grades and authenticity checks are AI estimates, not certified appraisals. Do not rely on them for high-value purchases; get an expert opinion.

## Not related to

This project is unrelated to GNOME Loupe (image viewer) or the Photo Loupe app.

## License

MIT, see `LICENSE`.
