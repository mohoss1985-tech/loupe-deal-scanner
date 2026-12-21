# R2: Tech, engines and v1 audit

## Sources
- v1 source: artifact PpFNnFhDxGusSK2VRq4ZXR, saved to `v1/index.html` (313 lines, read in full).
- Gemini models: https://aistudio.google.com/docs/models (ai.google.dev 301-redirects here)
- Gemini grounding: https://aistudio.google.com/docs/google-search
- Gemini image understanding / boxes: https://aistudio.google.com/docs/image-understanding
- Gemini tool combination: https://aistudio.google.com/docs/tool-combination
- Gemini rate limits: https://aistudio.google.com/docs/rate-limits (no Flash/Pro free numbers on the page; the live limits are at https://aistudio.google.com/rate-limit)
- OpenRouter limits: https://openrouter.ai/docs/api-reference/limits
- OpenRouter free vision models: https://openrouter.ai/models?max_price=0&input_modalities=image
- OpenRouter web search: https://openrouter.ai/docs/features/web-search
- OpenRouter structured outputs: https://openrouter.ai/docs/features/structured-outputs
- OpenRouter headers and endpoint: https://openrouter.ai/docs/api-reference/overview
- Not verified: Claude artifact camera permission. `describe_capabilities` was not called, so run it before building.

## Findings

### 1. v1 code audit
**Problems**
1. Everything lives in one 313-line file. UI, prompt, engine call, persistence and rendering are mixed. The engine is hard-wired to `sample.json`, so there is no adapter.
2. A single `sample.json` call with `webSearch` and the `complex` tier gives one long wait (estimated 15 to 40 s). The "Identifying / Checking sold prices" text is a fake 6 s timer.
3. Schema-in-prompt only. Nothing validates the response. `value_*` can be a string or null, and `render()` calls `+r.value_low` blindly.
4. There is no asking price, deal verdict, regions, boxes or tray.
5. The photo UI is `<input capture>` only. Retaking replaces `imgs[0]`, and "Scan another" resets the page.
6. Saved items lose the thumbnail in localStorage mode (`row.img` is only set when `assets` exists). The `/_blob/` URL is artifact-only.
7. A mid-list `remove` after `paint()` relies on `last` and `imgs[0]` staying in sync.
8. `save` and `render` use the globals `last` and `imgs`. Saved rows are keyed `'s'+Date.now()`, which can collide.
9. `s.limits()` is checked for `l.images`, but its shape is unknown. The `catch{}` hides failures.
10. Google Fonts is loaded from a CDN, which is fine for Pages but adds a blocking request.
11. The trailing `<script type="module">` (the `claude.hot` hot-reload snippet) is injected by the artifact host. It must not be copied into v2 source.
12. Accessibility is mostly good (aria-pressed, status live region, 44px targets). Keep it.

**Data contract (v1 response, inferred from the prompt and `render`)**
```json
{
  "category": "watch|banknote|coin|other",
  "name": "string", "maker_or_issuer": "string", "year_or_period": "string", "reference": "string",
  "confidence": "high|medium|low",
  "condition_grade": "string", "condition_notes": ["string"],
  "currency": "ISO",
  "value_low": 0, "value_mid": 0, "value_high": 0,
  "dealer_buy_price": 0, "private_sale_price": 0, "retail_ask_price": 0,
  "value_drivers": ["string"], "authenticity_checks": ["string"],
  "where_to_sell": ["string"], "photos_to_add": ["string"],
  "summary": "string",
  "sources": [{"title": "string", "url": "https://..."}]
}
```
The saved row adds `cur`, `at`, `img` and `id`. It drops `currency`.

**Inferred Claude runtime API (unknowns marked)**
- `window.claude.use(name)` returns a Promise of a capability or a falsy value. It is used for `'sample'`, `'assets'`, `'db'` and `'user'`.
- `sample.json(prompt, {images: Blob[], webSearch: bool, modelTier: 'complex'})` returns a parsed object.
- `sample.limits()` returns an object with an `images` boolean.
- Errors carry `e.code` of `rate_limited` or `not_granted`.
- Unknown:
  - whether `sample.json` accepts a schema argument
  - whether it streams
  - whether it accepts `modelTier: 'fast'`
  - whether `images` can be base64 strings
  - the shape of `limits()` beyond `images`
  - whether `sample.text` exists
- Mitigation: feature-detect (`typeof sample.stream`), and wrap every option in a try with a fallback to the plain call.

**Keep, split, drop**
- Keep: the shrink-to-canvas function, the `fmt` currency helper, the `esc` helper, the collection store (db with localStorage fallback), the CSS tokens and light/dark themes, the mode and hint copy, and the disclaimer.
- Split: engines, store, camera, schema/validation, render (HUD), tray overlay.
- Drop: the inline fake timers, and the `claude.hot` snippet.

**Module layout (plain ES modules, in `src/`)**
```
src/index.html          shell, with <!--INLINE:css--> and <!--INLINE:js--> markers
src/styles.css
src/main.js             boot, wiring, state
src/lib/util.js         esc, fmt, shrink, toB64, clamp
src/lib/schema.js       JSON schemas, normalize(), validate()
src/lib/prompts.js      identifyPrompt, priceDeal, trayPrompt
src/engine/index.js     createEngine(), pickEngine(), shared contract
src/engine/claude.js
src/engine/gemini.js
src/engine/openrouter.js
src/engine/demo.js      scripted data
src/ui/camera.js        getUserMedia, torch, capture, fallback
src/ui/hud.js           staged card, verdict, checklist
src/ui/overlay.js       boxes (pins and tray tags)
src/ui/settings.js      key dialog, engine picker
src/store.js            collection (db / localStorage)
```

**Bundle script (`tools/build.mjs`, Node, no deps)**
```js
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
const S = 'src/', read = f => readFileSync(S + f, 'utf8');
// topological order = import order; each module is wrapped in an IIFE-free ESM concat.
const order = ['lib/util.js','lib/schema.js','lib/prompts.js','engine/demo.js','engine/claude.js',
  'engine/gemini.js','engine/openrouter.js','engine/index.js','store.js','ui/camera.js',
  'ui/overlay.js','ui/hud.js','ui/settings.js','main.js'];
const strip = s => s.replace(/^import\s[^;]+;?\s*$/gm,'').replace(/^export\s+(default\s+)?/gm,'');
const js = order.map(f => `/* ${f} */\n` + strip(read(f))).join('\n');
const html = read('index.html');
const make = target => html
  .replace('<!--INLINE:css-->', `<style>${read('styles.css')}</style>`)
  .replace('<!--INLINE:js-->', `<script>{\nconst TARGET=${JSON.stringify(target)};\n${js}\n}</script>`);
mkdirSync('dist/artifact',{recursive:true}); mkdirSync('docs',{recursive:true});
writeFileSync('dist/artifact/index.html', make('artifact'));
writeFileSync('docs/index.html', make('pages'));
```
Rules for modules: top-level names must be unique across modules (prefix them). Use only named `export function` or `export const`. Do not use `import()` or default exports. `TARGET` lets `pickEngine()` hide the Gemini and OpenRouter key UI in the artifact. Check that the output contains no `import ` and no key string. For a quick dev loop, `src/index.html` can also use `<script type="module" src="main.js">` through `python3 -m http.server`.

### 2. Engine adapter

**Claude backend.** `sample.json(prompt,{images,webSearch,modelTier})`.
- `identify` stage: `webSearch:false`, `modelTier` unknown ('fast' if it exists, else the default).
- `price` stage: `webSearch:true`, `modelTier:'complex'`.
- Tray: `webSearch:false`. Boxes come from asking for `box_2d` in the prompt (see "Pinning" below). Claude is less accurate at box coordinates than Gemini, so ask for a 0 to 1000 grid and clamp.

**Gemini backend (browser, user key)**
- Models (as read on 2026-12-21):
  - Flash: `gemini-3.8-flash` (stable). The page calls it "previous-generation".
  - Flash-Lite: `gemini-3.5-flash-lite` (stable). The page recommends `gemini-helium` or this model for new projects.
  - Pro tier: `gemini-4-carbon` (strongest reasoning, image input), `gemini-4-neon`, `gemini-3.1-pro-preview`.
  - The page labels the Gemini 4 family `carbon`, `neon`, `helium` and `hydrogen` with no Flash or Pro tags.
  - Image input is confirmed for the Gemini 4 models on that page. For the Gemini 3 models it is not stated, but they are historically multimodal.
- **Default:** `gemini-3.8-flash` for identify and tray (cheap and stable). `gemini-helium` as an optional "fast" choice (fast, but vision not explicitly confirmed). Keep model IDs in a `MODELS` constant and a settings dropdown. Add a "Test key" button that lists models and falls back down the list if a 404 comes back. This is the main risk, because names change often.
- REST call. The docs now show a new `POST /v1beta/interactions` endpoint (header `Api-Revision: 2026-05-20`, `input:[{type:"text"},{type:"image",data,mime_type}]`). The classic `generateContent` call is not described on the pages I fetched. Unverified: whether `generateContent` is still accepted. Plan: implement `generateContent` first. Keep an `interactions` variant behind a flag and auto-switch on a 404 or 400 "unsupported".
- `generateContent` shape (draft):
```js
const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const body = {
  contents: [{role:'user', parts:[{text:prompt}, ...b64s.map(d=>({inline_data:{mime_type:'image/jpeg',data:d}}))]}],
  generationConfig: {temperature:0.2, responseMimeType:'application/json', responseSchema: SCHEMA},
  tools: grounded ? [{google_search:{}}] : undefined
};
fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key},body:JSON.stringify(body)});
```
- **Grounding plus JSON schema:** the docs I fetched do not say. The tool-combination page only covers google_search together with function calling. Safe plan: never combine them.
  - Call A (identify, condition, checks, boxes): schema on, no tools.
  - Call B (pricing): `google_search` on, no schema. Ask for a fenced JSON block. Parse with a tolerant `extractJson()`. Citations come from `groundingMetadata.groundingChunks[].web.{uri,title}`.
  - Optional: try schema plus grounding once. If the API rejects it, cache that result and use the 2-call plan.
- Grounding cost: the first 5,000 search requests per month are free (shared across Gemini 3+ models), then $14 per 1,000. A paid-tier default is 1,500 per day.
- **Bounding boxes:** `box_2d` is `[ymin,xmin,ymax,xmax]`, normalised 0 to 1000. Convert with `x = xmin/1000*W`. The inline limit is 20 MB per request (we send about 150 to 400 KB per image after shrinking). Up to 3,600 images are allowed.
- Free-tier rate limits: not on the docs page. The live values are shown at aistudio.google.com/rate-limit. Plan on a few requests per minute and a few hundred per day for Flash models. Limits are per project, and the daily quota resets at midnight Pacific. Treat a 429 as "wait N seconds" and show the retry time.
- Cost per scan (estimate, not verified): about 1 to 3 images at roughly 1,000 tokens each plus about 1,500 output tokens across 2 calls. That is well under US$0.01 on a Flash-class model, and free on the free tier. The grounded call counts against the 5,000 free searches.
- **Key safety**
  - Store in localStorage under `loupe.keys.v1`. Never in the repo and never in the URL or `postMessage`.
  - Say so in the UI: "stays in this browser; anyone with this device can read it".
  - Recommend that the user restrict the key by HTTP referrer to the Pages origin in Google AI Studio or Cloud Console, and set a low quota.
  - Provide a "Forget key" button and a one-line warning on shared devices.
  - Do not log request bodies.
- CORS: `generativelanguage.googleapis.com` accepts browser calls with the `x-goog-api-key` header (the official JS SDK works from the browser). Treat as expected, to be verified in the first smoke test.

**OpenRouter backend (third, per the owner's new request)**
- Endpoint: `POST https://openrouter.ai/api/v1/chat/completions`, OpenAI-compatible, header `Authorization: Bearer <key>`.
- Headers: `HTTP-Referer: <page origin>` and `X-OpenRouter-Title: Loupe` (`X-Title` also accepted). Both are optional and affect only app rankings. Browsers set `Referer` themselves, so add the extra headers only if the preflight succeeds. CORS is not documented on the pages I read. OpenRouter is widely used from browsers, but verify it in a smoke test and show a clear "blocked by CORS" message if not.
- Image input (OpenAI format): `content:[{type:'text',text},{type:'image_url',image_url:{url:'data:image/jpeg;base64,...'}}]`. The OpenRouter pages I fetched did not confirm this format. It is the standard OpenAI shape that OpenRouter documents elsewhere. Verify it in the smoke test.
- Free vision models (`:free`, from the filtered list on 2026-12-21):
  - `google/gemma-4-31b-it:free` and `google/gemma-4-26b-a4b-it:free` (262K context)
  - `nvidia/nemotron-3.5-super-vl:free` (1M) and `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`
  - `perplexity/pplx-decider-v1.3:free`, `...-flash-v1.3:free` and the `~perplexity/...-latest:free` aliases
  - The embed and rerank entries are not chat models. Ignore them.
- **Default free model:** `google/gemma-4-31b-it:free` for identify and condition (the largest of the Gemma family, general vision). Fallback chain: `nvidia/nemotron-3.5-super-vl:free`, then `google/gemma-4-26b-a4b-it:free`. Exclude the `pplx-decider` models from the default, because their purpose is not documented here. Keep the list in one constant and refresh it with `GET https://openrouter.ai/api/v1/models` (filter `architecture.input_modalities` includes `image` and a price of 0).
- Rate limits for `:free` models: 20 requests per minute. 50 requests per day if the account has bought less than 10 credits, and 1,000 per day once it has bought at least 10 credits (all-time). `GET /api/v1/key` returns `free_model_daily_requests {used, limit, remaining}`. Show it in the settings panel. A 429 carries `X-RateLimit-*` and sometimes `Retry-After`. At 50 requests per day, one full scan (2 calls) is about 25 scans per day, and one tray scan is 1 call.
- JSON: `response_format:{type:'json_schema',json_schema:{name,strict:true,schema}}`. Support is per endpoint, so some free endpoints may not support it. Add `provider:{require_parameters:true}` to route only to supporting endpoints. If that fails with an error, retry once with plain JSON in the prompt plus the tolerant parser. Always run `validate()` afterwards.
- Web search: append `:online` to the slug, or use `plugins:[{id:'web'}]`. It works with free models (for example `...:free:online`) but is **not free**: "extra costs, even with free models". With the Exa engine it is about $0.007 per request (10 results). So a free-only key cannot do grounded pricing for free.
- **Pricing recommendation for OpenRouter:**
  - Default: identify, originality and condition from the free vision model, with no search. Pricing is "model estimate", labelled `source:"model_estimate"` with low confidence.
  - Optional "Live prices" toggle: turn on `:online` (about $0.007 per scan, needs credits) and parse the citations from `message.annotations[].url_citation`.
  - Best quality path: if a Gemini key also exists, use OpenRouter or Gemini for identify and Gemini grounding for price.
- Error handling: 401 (bad key), 402 (no credits for a paid or `:online` call), 429 (rate limit), 5xx (retry once).
- Key safety is the same as Gemini. OpenRouter keys support a spending limit per key (credit limit), so recommend creating a dedicated low-limit key.
- The owner's local test key is never read or written by this research. The build must take the key only from the settings dialog or from an env var used by tests (`OPENROUTER_KEY`, never committed).

**Demo engine.** Three scripted items (a Ruhla chronograph at $5, a 1957 US $1 Silver Certificate, a silver coin) and one tray of 6 watches with boxes. It uses real v2 schema objects, simulated delays per stage (about 500 to 900 ms), and one item that gives each verdict (BUY, NEGOTIATE, PASS). No network. It is the default when no engine is configured.

### 3. Progressive stages (recommendation)
Options:
- **A. One call plus fake staging.** About 8 to 25 s total, and the stages are lies.
- **B. Two calls (fast identify, then grounded pricing).** About 2 to 4 s to the first card, and about 8 to 14 s to the verdict. Real stages. Costs one extra call.
- **C. Streaming** (`streamGenerateContent`, SSE, or OpenAI `stream:true`). Partial JSON is hard to parse and Claude's `sample` streaming is unknown.

**Recommend B.** The stages map to calls:
1. Call 1 (fast, schema, vision, no search, 2 to 4 s) returns identify, era, `checks[]` (with regions), condition and boxes. The HUD fills NAME, ORIGINAL % and CONDITION.
2. Call 2 (grounded, text-only, using Call 1's identification, about 5 to 12 s) returns the price range, channels and sources. The HUD then adds RESALE and the VERDICT.
- Call 2 does not need the image: pass the structured identification as text. That shortens it and saves tokens.
- Within Call 1, reveal checks one at a time on the client (150 ms apart) for the Astra feel. This is cosmetic, but the data is real.
- Verdict is computed on the client from `resale.mid`, `ask` and the margin rules (see contract), not by the model. The model only supplies the negotiation hint.
- The tray mode is one call and returns its boxes directly. Tapping a box starts a focus scan with a crop of that box.

### 4. Live camera
- `navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false})`. Set `<video playsinline muted autoplay>`. iOS Safari needs `playsinline` and a user gesture (a "Start camera" tap) before `play()`.
- HTTPS is required (or localhost). GitHub Pages is HTTPS, so it is fine.
- Claude artifact iframe: whether the sandbox grants `allow="camera"` is not verified. Call `describe_capabilities` before building. Plan: try `getUserMedia`, and on `NotAllowedError` or `SecurityError` show the fallback (`<input type=file accept="image/*" capture="environment">`, which v1 already proved works inside the artifact). The fallback must be a first-class path.
- Capture: draw `video` to a canvas (`videoWidth` by `videoHeight`), then `toBlob('image/jpeg',0.85)` and shrink to 1400 px (reuse `shrink`).
- Torch: `track.getCapabilities().torch` then `track.applyConstraints({advanced:[{torch:true}]})`. Works on Android Chrome. iOS Safari does not support it, so hide the button when the capability is absent.
- Focus: `focusMode:'continuous'` where `getCapabilities().focusMode` lists it. Tap-to-focus (`pointsOfInterest`) is Android-only, so show a tap ring regardless. iOS auto-focuses.
- Stop the stream on `visibilitychange` and when leaving the screen. Handle `NotFoundError`, `NotAllowedError` and `OverconstrainedError` with a friendly message.

### 5. Pinning checks to photo regions
Ask for `box` per check in `[ymin,xmin,ymax,xmax]` on the 0 to 1000 grid (Gemini's native format). Render as absolutely positioned `%` overlays on the displayed image (`left=xmin/10 %`, `top=ymin/10 %`). When the preview uses `object-fit:cover`, convert through the cover crop. Simplest: render the captured still with `object-fit:contain` in a wrapper with the image's own aspect ratio so percentages stay exact.

Draft prompt (Call 1):
```
You are checking a vintage {kind} for originality. Image 1 is the main photo.
For each originality check you can perform from the photos (3 to 6 checks, e.g. "Logo & font",
"Telemeter scale", "Pushers & crown", "Sub-dial", "Case back"), return status ok|warn|fail|unknown,
a short note (max 12 words), and box_2d = [ymin,xmin,ymax,xmax] normalised 0-1000 of the region
you examined. Also return item_box for the whole item. Return only JSON.
```
Schema (checks part):
```json
"checks":{"type":"array","items":{"type":"object","properties":{
 "label":{"type":"string"},"status":{"type":"string","enum":["ok","warn","fail","unknown"]},
 "note":{"type":"string"},"box_2d":{"type":"array","items":{"type":"integer"},"minItems":4,"maxItems":4},
 "photo":{"type":"integer"}},"required":["label","status","note"]}}
```
Validate: clamp to 0..1000, swap if min>max, drop boxes under 2% of the area. `photo` is the index when several images are sent. Original % = `round(100 * (ok + 0.5*unknown) / n)`, computed by the client (do not trust a model-given number).

## Decisions for Loupe v2
1. Plain ES modules in `src/`, bundled by `tools/build.mjs` (Node, no deps) into `dist/artifact/index.html` and `docs/index.html`. `TARGET` selects the engines shown.
2. One engine interface. Engines: `claude` (artifact only), `gemini`, `openrouter`, `demo`. `pickEngine()` order: artifact with `window.claude.use` gives `claude`, else the saved choice, else `demo`.
3. Two-call staging: Call 1 identify (schema, fast) then Call 2 grounded price (text). Verdict is computed on the client.
4. Gemini never combines the schema with `google_search` (undocumented). Schema for Call 1 and the tolerant JSON parser for Call 2.
5. Model IDs live in `MODELS` in one file, with a "Test key" fallback chain. Defaults: Gemini `gemini-3.8-flash`; OpenRouter `google/gemma-4-31b-it:free`.
6. OpenRouter free mode estimates prices without search and labels them as a model estimate. `:online` is an opt-in paid toggle.
7. All model output passes `normalize()` and `validate()` (`schema.js`) before reaching the UI. Missing numbers become `null` and render as a dash.
8. Boxes are `[ymin,xmin,ymax,xmax]` on a 0 to 1000 grid for every engine, and the original % is computed on the client.
9. Camera first, with the file input fallback treated as equal. Torch and focus shown only when the capability exists.
10. Keys are stored in localStorage only, with a warning, a "Forget key" button and referrer-restriction advice. No keys in the repo, the URL or logs. The bundle script fails the build if it finds a key-like string (`AIza`, `sk-or-`).
11. Keep the v1 collection (db or localStorage) and extend its row with `ask`, `verdict` and `thumb` (a data URL, so thumbnails also work on Pages).
12. Open items to verify at build time: the artifact camera permission, `sample.json` options (`schema`, a fast tier, streaming), Gemini `generateContent` vs `interactions`, OpenRouter CORS and image format.

## File-ownership plan
- **Builder A (engines and data):** `src/lib/schema.js`, `src/lib/prompts.js`, `src/engine/*`, `tools/build.mjs`, `tools/smoke.mjs` (a Node script with `OPENROUTER_KEY` and `GEMINI_KEY` from env that checks the contract). Owns the contract below.
- **Builder B (camera and capture):** `src/ui/camera.js`, `src/ui/overlay.js`, `src/lib/util.js`, `src/store.js`. Camera plus overlays plus collection.
- **Builder C / designer (shell and HUD):** `src/index.html`, `src/styles.css`, `src/ui/hud.js`, `src/ui/settings.js`, `src/main.js`. Calls only the contract below and uses the demo engine until A lands.
- Rules: nobody edits a file they do not own. If a contract change is needed, ask the owner of the file. `main.js` is the only place that imports across areas. Everything is stubbed to the contract on day one so C can run on `demo.js`.

## Shared API contract draft

```js
// engine/index.js
export const ENGINES = ['claude','gemini','openrouter','demo'];
export function pickEngine(settings)            // -> Engine
export function engineStatus(engineId)          // -> {ready:boolean, reason?:string, limits?:{remaining?:number}}

// Engine
// {
//   id: 'claude'|'gemini'|'openrouter'|'demo',
//   label: string,
//   caps: {camera:boolean, grounding:boolean, boxes:boolean, stream:false},
//   appraise(images, opts, onStage) -> Promise<Appraisal>,
//   scanTray(image, opts)          -> Promise<Tray>,
//   test()                          -> Promise<{ok:boolean, error?:string}>
// }
// images: Blob[] (JPEG, <=1400px).  opts: {kind:'watch'|'banknote'|'coin'|'auto', currency, market, notes, ask:number|null, live:boolean, signal:AbortSignal}
// onStage(stage, partial): stage in 'identify'|'originality'|'condition'|'resale'|'verdict'; partial = the fields now known
//   (Appraisal fields only; each stage is called once, in order).

// Appraisal (v2 schema, v1 fields kept)
// {
//  category, name, maker_or_issuer, year_or_period, reference, confidence,
//  condition_grade, condition_notes[], condition_pct:0-100,
//  checks:[{label, status:'ok'|'warn'|'fail'|'unknown', note, box_2d:[ymin,xmin,ymax,xmax]|null, photo:0}],
//  original_pct:0-100, item_box:[..]|null,
//  currency, value_low, value_mid, value_high, dealer_buy_price, private_sale_price, retail_ask_price,
//  value_drivers[], authenticity_checks[], where_to_sell[], photos_to_add[], summary, sources:[{title,url}],
//  price_basis:'sold_listings'|'model_estimate',
//  ask: number|null,
//  deal: {verdict:'BUY'|'NEGOTIATE'|'PASS'|'UNKNOWN', margin:number|null, max_pay:number|null, hint:string},
//  engine:string, at:number
// }

// Tray
// { items:[{id, label, guess, ask_hint:number|null, est_low, est_high, score:0-1, box_2d:[..], best:boolean, note}],
//   summary:string, currency, engine, at }

// engine/*.js each export: createEngine(settings) -> Engine
// engine/demo.js also exports DEMO_ITEMS (3) and DEMO_TRAY.

// lib/schema.js
export function normalize(raw, opts)    // -> Appraisal (never throws, fills null)
export function validate(a)             // -> {ok, errors[]}
export function computeDeal(a)          // verdict rules, below
export function originalPct(checks)
export function boxToPct(box)           // -> {left,top,width,height} in %
export const APPRAISAL_SCHEMA, IDENTIFY_SCHEMA, TRAY_SCHEMA

// computeDeal: margin=(mid-ask)/mid after 15% selling cost; BUY if margin>=0.35 and confidence!='low' and original_pct>=70;
//   NEGOTIATE if margin>=0.10 (max_pay = round(mid*0.85*0.65)); else PASS. No ask gives UNKNOWN with a suggested max_pay.

// ui/camera.js
export async function startCamera(videoEl, {onError})   // -> {stop(), capture():Promise<Blob>, torch:{supported, set(on)}, switch()}
export function fileFallback(inputEl, cb)

// ui/hud.js
export function createHud(rootEl)       // -> {reset(), stage(name, partial), done(appraisal), error(msg)}

// ui/overlay.js
export function showChecks(containerEl, checks)   // pins on the photo
export function showTray(containerEl, tray, onPick)

// store.js
export async function initStore()       // -> {list(), save(appraisal, thumbDataUrl), remove(id), onChange(cb)}

// ui/settings.js  (keys: localStorage 'loupe.keys.v1' = {gemini?, openrouter?, engine?, model?, live?})
export function loadSettings(), saveSettings(s), forgetKeys()
```
