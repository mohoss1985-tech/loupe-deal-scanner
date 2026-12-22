# Wave 2, Builder P: precise data pipeline (EUR 0/month)

Status 2026-12-21: code done, tested live **locally**, **NOT deployed** (the Cloudflare token lacks a permission, see below).
`node tools/build.mjs && node tools/check.mjs`: green (61 checks). `NODE_USE_ENV_PROXY=1 node tools/smoke-precise.mjs --local`: 12/12 live.

## Worker URL
- **Not deployed yet.** `src/engine/precise.js` has `PRECISE_API = 'https://loupe-api.mohoss1985.workers.dev'` as a **placeholder guess**. Replace it with the URL that `wrangler deploy` prints, then rebuild.
- **Do not push the Pages build before the Worker is live.** `precise` is now the default engine on Pages, so until then a scan fails with "Couldn't reach the engine" (the demo still works).

## Blocker: Cloudflare token permission
- `GET /user/tokens/verify`: the token is valid. `GET /accounts/{id}/workers/scripts`: OK.
- `wrangler kv namespace create CACHE`, `GET .../storage/kv/namespaces` and `GET .../workers/subdomain` all fail with **Authentication error [10000]**.
- The token needs: **Account → Workers KV Storage: Edit**, **Account → Workers Scripts: Edit**, and (for wrangler) **Account → Account Settings: Read** and **User → User Details: Read**. The simplest fix is the dashboard template **"Edit Cloudflare Workers"** (it includes all of them).
- I stopped there and did not deploy without KV.

## Deploy steps (once the new token is in keys.env)
```sh
cd worker
set -a; source "../../free-ai-keys/keys.env"; set +a     # env vars only, never committed
npx wrangler@4 kv namespace create CACHE                  # paste the id into wrangler.toml, then uncomment the [[kv_namespaces]] block
printf %s "$NUMISTA_API_KEY" | npx wrangler@4 secret put NUMISTA_API_KEY
printf %s "$GEMINI_API_KEY"  | npx wrangler@4 secret put GEMINI_API_KEY
npx wrangler@4 deploy                                     # prints https://loupe-api.<subdomain>.workers.dev
node ../tools/smoke-precise.mjs https://loupe-api.<subdomain>.workers.dev
```
**eBay (later, once eBay verifies the account):** one command adds both secrets, and `/comps` starts working on the next request with no code change or redeploy:
```sh
cd worker && printf %s "$EBAY_CLIENT_ID" | npx wrangler@4 secret put EBAY_CLIENT_ID && printf %s "$EBAY_CLIENT_SECRET" | npx wrangler@4 secret put EBAY_CLIENT_SECRET
```

## Endpoints (`worker/src/index.js`, no npm deps; wrangler bundles `src/lib/numis.js` in)
| Endpoint | What | Cache |
|---|---|---|
| `GET /health` | `{ok, numista, gemini, ebay, cache, ratelimit}` | none |
| `POST /identify` `{images:[{mime,data}], kind, notes}` | Gemini reads category, country, denomination (+ `denomination_visible`), face value, year, mint mark, legend, reference, maker/model, `search_query`, grade (mapped to Numista `numista_grade`), checks with boxes. `{mode:'tray'}` returns tray items (no prices). Prompts are server-owned (no open LLM proxy). | none |
| `GET /candidates?q=&category=&country=&year=&hint=&wide=` | Numista `/types` search. Country → issuer code through `worker/src/issuers.js` (generated from `/v3/issuers`). Narrow to wide: issuer+year → issuer → year → q. Ranked by `candidateScore`, top 5 (8 when `wide=1`), with obverse/reverse thumbnails, Numista URL and a match word. | 24 h |
| `GET /prices?type=&issue=&year=&currency=` | Type details, issues (picks the plain issue of the year, not proof/BU), prices by grade, and `face` = `faceValueInfo(type)` | 24 h each |
| `GET /comps?q=&kind=&currency=` | eBay Browse `item_summary/search` (FIXED_PRICE, category by kind, marketplace by currency), outliers dropped, p25/median/p75, top 6 items, labelled "asking prices, not sold". **501 `not_configured`** until the eBay secrets exist. App token cached in KV. | 6 h |

- **CORS:** only `https://mohoss1985-tech.github.io` and `http://localhost|127.0.0.1:*`. Any other Origin gets a 403. Requests with no Origin (curl, smoke) are allowed, so the rate limit is the real guard.
- **Rate limit:** Workers Rate Limiting bindings, per IP: 60/min API and 10/min `/identify`. Falls back to an in-isolate counter if the bindings are missing. No KV writes are spent on rate limiting.
- **Gemini chain:** `gemini-3.8-flash` (20 s timeout) → `3.5-flash` → `3.5-flash-lite` → `flash-lite-latest` (15 s each). Checked live: 3.8/3.5/3.6-flash often answer 503 "high demand", 3.7-flash took 116 s (so it is not in the chain), and 3.5-flash-lite answers in about 1 s.

## Face-value rule (`src/lib/numis.js`, shared by the Worker, the client and check.mjs)
- `faceValueInfo(type)` applies when Numista's object type is **"Standard circulation coins"**, the coin is not demonetised, and the currency is EUR/USD/GBP/CHF. Circulating €2 commemoratives and collector coins are excluded, so they use the Numista price.
- `valueFromGrades(prices, grade, face, currency)`: value = face value unless Numista's price for the grade is higher. Face is only compared in the same currency. Basis is `face_value` or `numista`.
- Grade: `gradeFromText()` maps VF/"very fine"/Sheldon numbers/condition % to g…unc. With no grade it uses VF.
- UI: "Face value: €0.20" shows in the peek and in the Catalogue block, with hint "Don't pay more than face value (€0.20)". `computeDeal` gives PASS for any ask above about €0.

## Client
- `src/engine/precise.js`: `createPreciseEngine`, `preciseStatus`, `PRECISE_API`, `PRECISE_ASK_DISCOUNT` (0.85).
  - `appraise` stages: identify → candidates → **`opts.confirm(candidates, {clues, photo, hidden})`** → stages identify/originality/condition fire after confirmation → prices + comps in parallel → resale.
  - Never prices before confirmation. "None of these" gives no price (CAN'T TELL) with an honest summary.
  - Watches: clues plus eBay asking prices only (discounted 15 %, needs N ≥ 5). With no eBay: no price, and "Price comparisons from eBay coming soon…".
  - Extra Appraisal fields: `price_basis` ('catalogue'|'face_value'|'asking_listings'|'none'), `face_value`, `catalogue`, `grade_prices`, `comps`, `comps_status`, `clues`.
  - `scanTray` uses `/identify` with `mode:'tray'`.
- `src/ui/confirm.js` (new): `confirmCandidates()`, the "Which one is it?" dialog.
  - Native radios in a radiogroup, 2 Numista thumbnails per row, match dots + word, "None of these", Retake/Escape = abort.
  - Preselects only on ≥ 0.9 vs ≤ 0.5.
  - Shows a tip when the value isn't printed on the visible side.
- `src/engine/index.js`: `precise` is in ENGINES/MODELS/engineStatus/createEngine. `availableEngines()` on Pages = `['precise','demo','gemini','openrouter']`. `pickEngine` default on Pages = precise; the artifact is unchanged (claude, demo fallback).

## Every edit outside my new files
- `src/main.js`: imports `confirmCandidates`; `mnOpts()` adds `confirm: (cands, ctx) => confirmCandidates(cands, {...ctx, signal})`.
- `src/ui/sheet.js`: new exported `preciseHtml(a)` (face value, catalogue line, grade table with "(yours)", source + date, eBay comps or "coming soon"), inserted after the Deal section; "Face value: €X" line in the peek.
- `src/ui/hud.js` **(bug fix)**: `uiMoney` rounded to whole units, so €0.20 showed as "€0". It now shows 2 decimals under 10 when the value isn't whole.
- `src/ui/settings.js`: `SET_ENGINE_INFO.precise` label.
- `src/styles.css`: minimal block at the end for `.confirm*`, `.face-value`, `.grades`, `.comps` (the designer will restyle).
- `tools/build.mjs`: ORDER += `lib/numis.js`, `engine/precise.js`, `ui/confirm.js`.
- `tools/check.mjs`: +34 checks (grade mapping, face-value rule, commemorative/demonetised exclusions, currency mismatch, candidate ranking, comp stats); the key scan now covers `worker/` and `.toml`.
- New: `src/lib/numis.js`, `src/engine/precise.js`, `src/ui/confirm.js`, `worker/wrangler.toml`, `worker/src/index.js`, `worker/src/issuers.js`, `tools/smoke-precise.mjs`.

## Verified live (2026-12-21, Worker handler run in Node with the real keys)
- Numista search `20 euro cent` + Germany + 2004 → "20 Euro Cents (1st map), Germany, Federal Republic of", strong match, with images. The 2004 D issue's prices: G–XF €0.20, AU €0.50, UNC €0.80 → **value €0.20 (face value)**.
- Photos of both sides of a German 20c (Numista catalogue pictures fetched at run time) → Gemini read "20 euro cent, Germany, 2002" → Numista → **€0.20 end to end**.
- **Key finding:** with only the German national side (Brandenburg Gate, the same design on 10/20/50 cent) the lite model guessed **"50 euro cent"**, which is the failure the owner reported. Fixed with `denomination_visible`: the search goes wide by unit, ranks the guess first, and the picker lists every value of that country and year (the 20c is offered).
- Ruhla demo photo → watch, maker Ruhla, model Eurochron, 3 checks. `/comps` → 501 not_configured. CORS allow/deny OK. `wrangler deploy --dry-run` bundles fine (72 KiB).

## Open issues
1. Deploy is blocked on the token permission (above). Then set `PRECISE_API`, rebuild, run the smoke against the URL, and only then push Pages.
2. The busy Gemini models mean most answers currently come from `3.5-flash-lite`. It reads well but guesses; the confirmation step is the safety net. The reader sometimes says `denomination_visible:false` even when the value is visible, which only widens the picker.
3. Numista free plan is 2,000 requests/month. A coin scan costs about 3–5 uncached calls. KV caching helps, but there is no monthly counter yet.
4. The browser hotlinks Numista thumbnails (CC BY-NC-SA, credited "Image: Numista"). Numista 403s requests without a browser User-Agent; browsers are fine.
5. eBay category IDs (31387 watches, 11116 coins, 3412 banknotes) and the Buy API production approval are unverified until the keys arrive.
6. The client never ran in a real browser with the live Worker (no deploy). The `confirm.js` UI was build- and syntax-checked only, not clicked through.


## v2.4 market prices (2026-12-22)
- Gemini grounding free quota: checked https://aistudio.google.com/docs/pricing on 2026-12-22. Free tier: grounding "Not available" for 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite, 3.1 Flash-Lite, 3 Flash Preview; only gemini-2.5-flash-lite shows "Free of charge, up to 500 RPD", and that model (and 2.5-flash) now returns 404 "no longer available to new users". The 5,000 free grounded prompts/month on Gemini 3 are in the Paid tier column. Test calls with the owner's key: 3.5-flash-lite, flash-lite-latest and 3.1-flash-lite with `google_search` -> 429 RESOURCE_EXHAUSTED; the same model without tools -> 200.
- Groq browser search: the key in keys.env is rejected (401). groq/compound is decommissioned.
- Scraping search-engine result pages was ruled out (bot challenges; not a legitimate free source).
- So /market = grounding (auto, once quota exists) -> Tavily (if TAVILY_API_KEY) -> honest fallback with Chrono24 / eBay sold / Catawiki searches.
