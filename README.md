# Loupe: flea-market deal scanner

Camera-first "is this a good deal?" scanner for vintage watches, coins and banknotes: point, enter the asking price, and get BUY, NEGOTIATE or PASS in seconds.

![One photo, five pieces, each with its sourced price](screenshots/v27/live-mixed-overlap.webp)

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
- Several pieces in one shot (v2.7): point at a table and tap once. Loupe boxes up to 20 watches, coins and notes, reads each one and prices it with the same sourced rules as a single scan
- Modes: watch, banknote, coin, not sure; currency, market and notes
- Collection (saved locally), light and dark themes, demo mode
- Every price says where it comes from: "Source: … ↗" right under the price tag, with the date it was checked (Numista type page for coins and notes; for watches the top 3 web prices, each marked sold or asking, plus "See all N sources")
- Watches: what is known about the maker, the movement and the reference, how to date the piece and what to look out for, each line with its source page
- Silver and gold coins: what the metal alone is worth today, with the sum, the source and the day; weight, size, mintage and end of legal tender to check the coin in the hand

## Where watch prices come from (v2.6)

Watches have no free catalogue. The Worker's `GET /market` searches the web with the brand, model, reference, caliber and era, and returns prices with the page each one was found on. URLs only ever come from a real search, never from a model.

- **Only this watch counts.** The text of each price must name the reference, else the caliber, else the brand and model. Other models, other periods, parts, clocks, shipping costs, discounts, estimates and open bids are left out, and the app says how many.
- **Enough prices, or no range.** A range needs 3 dated sales from the last 5 years or 5 asking prices. With fewer, the listings are shown one by one, with no range and no verdict.
- **Dates are sale dates.** A sale without a date is shown but not counted.
- **Asking prices are lowered 15 %** for what usually sells; sales are used as they are.
- **A maker alone is not enough.** The app then asks for a photo of the case back or movement.

The search uses Tavily's free plan (secret `TAVILY_API_KEY`), or Gemini with Google Search if the key has quota for it. Marketplace pages are never fetched. Results are kept for 24 h (6 h when nothing was found). If nothing fits, the app offers ready-made Chrono24, eBay sold and Catawiki searches.

## Several pieces in one photo (v2.7)

One tap, no mode to choose. The first AI call lists every piece; if there is only one, the same call also reads it, so a single scan costs nothing extra.

- **Each piece is read from its own full-resolution crop**, 4 crops per call. Dates are then zoomed, 10 per call. 20 pieces take 8 AI calls, under the server's limit of 10 a minute.
- **Same price rules as a single scan.** In a group nobody confirms a match, so only an exact catalogue match gets a price. A date that is not certain is asked, unless every possible year has the same value.
- **Identical coins cost one lookup.** At most 2 new watches per photo are searched by themselves (2 of the 60 daily searches each); the others wait for a tap.
- **Euro coins measure each other.** A coin side without a printed value is checked against the size of its neighbours.
- **One bad piece never spoils the rest.** Each one is done, waiting, unsure or failed by itself, and says so in plain words.
- **No guessed values and no ranking.** Engines without the catalogue show names only.

`tools/multi-eval.mjs` measures this on the photos in `tools/fixtures/multi/`. Results on 2026-12-22, with the smallest free Gemini model:

| Photo | Pieces | Found | Wrong boxes | Named correctly |
|---|---|---|---|---|
| Note, coin on it, two touching coins, tilted watch, price tag | 5 | 5 | 0 | 4 (the note's date is covered: wrong series, marked unsure) |
| Euro coins, some overlapping | 17 | 17 | 0 | 14, most by value only: their country is on the other side. 2 priced |
| US silver coins | 7 | 7 (4 in one of three runs) | 0 | 6 by value, before the last changes to the catalogue search. 0 priced |
| Two watches / three watches | 2 / 3 | 2 / 3 | 0 | 2 / 3, brand only |
| Six early watches in a showcase | 6 | 6 | 1 (a loose case lid) | 0: no readable maker, marked unsure |
| Very full table, blurred | about 60 | 20 on the second try, which the app does by itself | 0 | not measured |

No piece got a wrong price in the last run of each photo. Two did in earlier runs, and both causes are fixed and covered by tests.

## Where the facts come from (v2.6)

- **Coins:** the Numista catalogue. The metal value is weight × fineness × spot price ([gold-api.com](https://gold-api.com/), converted at the ECB rate). It is a floor, not a sale price.
- **Watches:** `src/lib/watchref.js` holds 31 makers, 62 movements and 3 references. Each fact names the page it was read on (Wikipedia, CC BY-SA; Caliber Corner; Omega; Longines and others). Facts are in the project's own words, with no copied text or pictures. Movement years are partly gathered by collectors, so they are marked "about".
- **Free allowances:** the Worker counts its Numista calls and web searches per month and stops just before the limit. Pieces looked up recently still work, and the app says when the month starts again. `GET /health` shows the count.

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
node tools/check.mjs      # self-checks (about 250)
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
