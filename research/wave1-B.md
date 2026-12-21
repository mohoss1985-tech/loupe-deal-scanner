# Wave 1, Builder B: engines, deal maths, build

Status 2026-12-21: done. `node tools/build.mjs && node tools/check.mjs` is green with A's files in place (21 modules, 27 checks).

## Contract change requests
None blocking. Two notes for the lead:
1. **Ruhla photo.** I found no public-domain or CC0 photo of a Ruhla *chronograph*. The demo uses a CC0 **Ruhla Eurochron** (a GDR quartz watch, Ministry of the Interior 30-year award). The name, era (1980s) and checks match that photo. Resale $200–240, original 97 % and condition 78 % are kept from §7 (the Astra figures) and flagged `illustrative: true`. They are not a market price for this watch.
2. **Original 97 %.** `originalPct()` = ok 1, warn/unknown 0.5, fail 0, **capped at 97**, because photos alone never prove 100 %. That is also how the Ruhla shows 97 % with 4 ok checks.

## What I built
| File | What |
|---|---|
| `src/lib/util.js` | §8 helpers + `LoupeError`. Extras: `LOUPE_ERROR_TEXT` (§4.7 copy per code), `errorFromHttp(status, body, headers)`, `fetchJson(url, init)` |
| `src/lib/schema.js` | `APPRAISAL_SCHEMA`, `IDENTIFY_SCHEMA`, `TRAY_SCHEMA` (+ `PRICE_SCHEMA`), `normalize` (never throws), `validate`, `originalPct`, `boxToPct`. Extras: `normalizeTray`, `normBox`, `STAGES`, `STAGE_FIELDS`, `stagePartial` |
| `src/lib/deal.js` | `FEES` (dated 2026-12-21), `computeDeal`. Extras: `DEAL_DEFAULTS`, `feeFor(price, category, platform, overridePct)` |
| `src/lib/prompts.js` | `identifyPrompt`, `pricePrompt`, `trayPrompt` (+ `fullPrompt`). They keep the v1 appraiser wording and JSON keys |
| `src/lib/settings.js` | `loadSettings`/`saveSettings` (`loupe.settings.v1`), `loadKeys`/`saveKeys`/`forgetKeys` (`loupe.keys.v1`). Extra: `SETTINGS_DEFAULTS`, plus `kind` stored in settings |
| `src/lib/stats.js` | `recordScan`, `sessionStats` (medians, sessionStorage), `logFeedback` (last 100 in localStorage) |
| `src/lib/run.js` (new) | `runTwoCall()`: the shared stage driver for the real engines |
| `src/engine/demo.js` | `createDemoEngine`, `DEMO_ITEMS` (3), `DEMO_TRAY`. Extras: `DEMO_TRAY_FOCUS`, `DEMO_TIMINGS`, `nextDemoItem()`, `demoImageBlob(id)` |
| `src/engine/claude.js` | `createClaudeEngine`, `claudeStatus`, `claudeSampleReady` |
| `src/engine/gemini.js` | `createGeminiEngine`, `geminiStatus`, `GEMINI_MODELS` |
| `src/engine/openrouter.js` | `createOpenrouterEngine`, `openrouterStatus`, `openrouterLimits`, `OPENROUTER_MODELS` |
| `src/engine/index.js` | `ENGINES`, `MODELS`, `pickEngine`, `engineStatus`. Extras: `createEngine(id, s)`, `availableEngines()` (artifact: claude+demo; pages: demo, gemini, openrouter), `engineLimits(id)` (async). Also re-exports every `create*Engine` |
| `src/assets/demo/*` | 4 WebP photos (44–128 KB), the generated `images.js` (`DEMO_IMG`), and `CREDITS.md` (sources and licences) |
| `tools/build.mjs` | Regenerates `images.js` from the photos, concatenates modules in §9 order (+ `lib/run.js`) and inlines CSS. Writes `docs/index.html` (+ `.nojekyll`) and `dist/artifact/index.html` |
| `tools/check.mjs` | Fails on: missing outputs, wrong `TARGET`, import statements or `import()` left, a local `<script src>` or css link left, key-like strings (AIza…, sk-or-…, sk-ant-…, bearer) in outputs, src or tools, a JS syntax error in the bundle (`node --check`), the deal self-test (20 cases), or a demo verdict that differs from §7 |
| `tools/smoke.mjs` | Live test of the real engines on the demo photos. Keys come from env only and are never printed. Flags: `openrouter|gemini`, `--no-tray`, `--tray-only`, `--live`, `--debug` |

## Behaviour details A relies on
- **Build input.** `src/index.html` can use the `<!--INLINE:css-->`/`<!--INLINE:js-->` markers, or plain `<link href="styles.css">` + `camera.css` and `<script type="module" src="main.js">`. Both get inlined. `<!--DEV-ONLY-->…<!--/DEV-ONLY-->` is stripped. The bundle is one inline `<script type="module">` starting with `globalThis.TARGET="pages"|"artifact"`. Top-level declarations at column 0 are checked for duplicate names, and the build fails on any.
- **Stages.** Every engine calls `onStage` exactly 4 times, in order. Real engines fire identify, originality and condition together when call 1 returns (A staggers the pins), then resale after call 2. `partial` is cumulative.
- **Demo.**
  - `appraise` takes `opts.demoId` (`'ruhla'|'note'|'coin'|'tray-best'`) and `opts.ask`. When `ask` is undefined, the scripted ask ($5 / $12 / $120) is used.
  - Timings are 700/1300/1900/3200 ms, and the call resolves at 3500. The tray resolves at 1200.
  - The tray's best item (label 2, gold diamond-set wristwatch) has `demo_id:'tray-best'`. Its focus scan uses boxes relative to the crop, and its ask is null, so the sheet shows "Add the asking price".
  - `?fail=` switch:
    - `429`: rate_limited, retryAfter 40, thrown at 700 ms
    - `401`: bad_key
    - `network`
    - `cors`
    - `bad_output`: thrown after originality, so the partial rows stay
    - `402`: a normal result with `notice:'no_credits'`
    - `empty`: a tray with 0 items
- **Appraisal extras.**
  - `origin`: country, for the HUD's second line
  - `negotiation_hint`
  - `illustrative`
  - `notice` (`'no_credits'|null`)
  - `demo_id`
- **Deal extras.**
  - `shipping`, `target_roi`, `platform` and `ask`, for the "How we got {max}" row
  - `fee_pct` is a percentage (15). `roi` is a fraction (1.8 = 180 %)
  - Verdict rules are exactly as in §8. BUY also needs `original_pct` to be non-null and ≥ 70
- **Errors** are always `LoupeError` with the §8 codes. Real 429s carry `retryAfter` in seconds, from Retry-After, X-RateLimit-Reset or Google RetryInfo. When every free OpenRouter model is busy, the error is `rate_limited` with a 30 s retry.

## Engines: what was verified (2026-12-21)
- **Claude.** I read `describe_capabilities('sample', types)`. Calls use `sample.json(prompt, {images, modelTier:'default', webSearch, signal})`.
  - `modelTier` takes `quick|default|complex`. `quick` is too weak for appraisal, so I use `default` for both calls, for speed.
  - Web search is used only if `(await sample.limits()).webSearch`.
  - Error codes are mapped: `cancelled`→aborted, `rate_limited`, `images_unavailable`/`not_granted`/`sampling_disabled`/…→not_granted, `invalid_json`/`refused`/`empty_completion`→bad_output, `upstream_error`→network.
  - **The artifact must be declared with `declare_capabilities`:** `{sample:{images:true, webSearch:true}, db:{…}, assets:{…}}`. The capability docs say a page that searches must declare `webSearch:true`. For a new page: publish first, then declare.
- **Gemini.** Model IDs come from aistudio.google.com/docs/models: `gemini-3.8-flash` (default, stable), `gemini-helium`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`, `gemini-4-neon`. All are listed as supporting Google Search grounding.
  - The docs now show a new `/v1beta/interactions` API. `models/{m}:generateContent` still answers: a fake key returns 400 API_KEY_INVALID, not 404. CORS preflight from a github.io origin is allowed for `x-goog-api-key`.
  - Call 1 uses `responseJsonSchema`, then steps down to `responseSchema`, then to plain JSON if the API rejects the field.
  - Call 2 uses `tools:[{google_search:{}}]` with no schema and `extractJson`. Citations come from `groundingMetadata.groundingChunks`.
  - If a model returns 404, the next one in the chain is tried. `test()` lists the models the key can see.
  - **Not live-tested:** I was given no Gemini key for testing, so I didn't use the one in keys.env.
- **OpenRouter.** I checked live with `GET /api/v1/models` for models that are free and take image input:
  - `google/gemma-4-31b-it:free` (default)
  - `nvidia/nemotron-3.5-super-vl:free`
  - `google/gemma-4-26b-a4b-it:free`
  - `openrouter/free`

  Other details:
  - CORS preflight is allowed for Authorization, HTTP-Referer and X-Title. Retry-After is exposed, X-RateLimit-* is not.
  - `response_format` is tried as json_schema, then json_object, then none, remembered per model.
  - On 404/429/5xx the call falls back through the model chain.
  - Live prices (`settings.live`) use `:online` on the price call only. A 402 falls back to a free estimate with `notice:'no_credits'`.
  - `GET /key` returns `free_model_daily_requests` as `{remaining, limit, used}`. This key has 50/day.

## Smoke results (OpenRouter, owner's key from env, demo photos only)
- `test()`: ok, `google/gemma-4-31b-it:free`, 50 of 50 free requests left today.
- `appraise` and `scanTray` on two runs at about 12:24 and 12:27: **every free vision endpoint was down upstream.** Both Gemma models returned 429 "temporarily rate-limited upstream". Nemotron and `openrouter/free` returned 503 "content safety screening is temporarily unavailable". The engine walked the whole chain and raised `rate_limited` ("Free models are busy. Try again in 30 s."), which is the intended §4.7 path.
- Third run at about 12:33 gave the same result (Gemma 429 upstream, Nemotron and openrouter/free 503). Failed calls did not use up the daily allowance: it still showed 50 of 50.

## Open issues
1. No real engine has given a full answer end to end yet (OpenRouter's free tier was down upstream; Gemini was not tested). Rerun `NODE_USE_ENV_PROXY=1 OPENROUTER_KEY=… node tools/smoke.mjs openrouter --debug` later. `NODE_USE_ENV_PROXY=1` is only needed inside the sandbox.
2. Demo prices are illustrative and none were checked against sold listings (see `src/assets/demo/CREDITS.md`). The check boxes were measured by eye.
3. The bundle is about 664 KB because about 480 KB of it is the inlined demo photos as base64.
4. Claude `modelTier:'default'` for the price call. v1 used `complex`. Switch it if the quality is too low.
5. Node prints a MODULE_TYPELESS_PACKAGE_JSON warning when check/smoke import `src/` (there's no `"type":"module"`). It is harmless. A `src/package.json` with `{"type":"module"}` would silence it if the lead wants that.
