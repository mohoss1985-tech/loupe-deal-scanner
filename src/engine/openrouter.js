// engine/openrouter.js (Builder B). OpenRouter chat completions (OpenAI format) with the user's own key.
// Default: a free vision model, no web search -> prices are a model estimate.
// Opt-in "Live prices" (settings.live): the price call uses ':online' (paid web search, needs credits).
import { LoupeError, toB64, shrink, extractJson, errorFromHttp, fetchJson } from '../lib/util.js';
import { IDENTIFY_SCHEMA, AUTO_DETECT_SCHEMA, PRICE_SCHEMA, TRAY_SCHEMA, normalizeTray } from '../lib/schema.js';
import { identifyPrompt, autoPrompt, pricePrompt, trayPrompt } from '../lib/prompts.js';
import { loadKeys } from '../lib/settings.js';
import { runTwoCall } from '../lib/run.js';
import { plainMulti } from '../lib/multi.js';

const OR_BASE = 'https://openrouter.ai/api/v1';
/** Free + image input, checked 2026-12-21 via GET /api/v1/models (pricing 0, input_modalities has image). */
export const OPENROUTER_MODELS = [
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'google/gemma-4-26b-a4b-it:free',
  'openrouter/free',
];

let orLimits = null; // {remaining, limit, used} from /key
const orFormatMode = {}; // model -> 'json_schema' | 'json_object' | 'none'

function orKey() {
  const k = loadKeys().openrouter;
  if (!k) throw new LoupeError('no_key');
  return k;
}

function orHeaders(key) {
  const h = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'X-Title': 'Loupe' };
  try { if (location?.origin?.startsWith('http')) h['HTTP-Referer'] = location.origin; } catch {}
  return h;
}

async function orCall(key, model, content, { schema = null, schemaName = 'answer', signal } = {}) {
  const mode = orFormatMode[model] || (schema ? 'json_schema' : 'none');
  const body = { model, messages: [{ role: 'user', content }], temperature: 0.2 };
  if (schema && mode === 'json_schema') body.response_format = { type: 'json_schema', json_schema: { name: schemaName, strict: false, schema } };
  else if (schema && mode === 'json_object') body.response_format = { type: 'json_object' };
  const r = await fetchJson(`${OR_BASE}/chat/completions`, { method: 'POST', headers: orHeaders(key), body: JSON.stringify(body), signal });
  const apiErr = r.json?.error;
  if (!r.ok || apiErr) {
    const status = !r.ok ? r.status : +apiErr?.code || 500;
    // Endpoint can't do this response_format: step down and retry once per level.
    if (schema && status === 400 && mode !== 'none' && /response_format|json_schema|structured|schema/i.test(r.text)) {
      orFormatMode[model] = mode === 'json_schema' ? 'json_object' : 'none';
      return orCall(key, model, content, { schema, schemaName, signal });
    }
    const err = status === 404 ? new LoupeError('bad_output', `Model ${model} is not available.`) : errorFromHttp(status, r.text, r.headers);
    err.status = status;
    throw err;
  }
  orFormatMode[model] = mode;
  const msg = r.json?.choices?.[0]?.message || {};
  let text = msg.content;
  if (Array.isArray(text)) text = text.map((p) => p?.text || '').join('');
  if (!text && msg.reasoning) text = msg.reasoning; // some reasoning models put the JSON there
  if (!text) throw new LoupeError('bad_output');
  const sources = (msg.annotations || [])
    .filter((a) => a?.type === 'url_citation' && a.url_citation?.url)
    .map((a) => ({ title: a.url_citation.title || a.url_citation.url, url: a.url_citation.url }));
  return { text, sources, model: r.json?.model || model };
}

/** Chosen model first, then the free chain on 404 / 429 / 5xx (free endpoints are often busy). */
async function orCallChain(key, preferred, content, o) {
  const chain = [...new Set([preferred, ...OPENROUTER_MODELS].filter(Boolean))];
  let last, limited = null;
  for (const m of chain) {
    try {
      return await orCall(key, m, content, o);
    } catch (e) {
      last = e;
      if (e.code === 'aborted' || e.code === 'bad_key' || e.code === 'no_credits') throw e;
      if (!(e.status === 404 || e.status === 429 || e.status >= 500 || e.code === 'bad_output')) throw e;
      if (e.code === 'rate_limited') limited = e;
    }
  }
  // Every free model busy: report it as a rate limit so the UI shows the countdown + Retry.
  if (limited) throw new LoupeError('rate_limited', `Free models are busy. Try again in ${limited.retryAfter || 30} s.`, limited.retryAfter || 30);
  throw last || new LoupeError('bad_output');
}

async function orImageParts(images) {
  const out = [];
  for (const b of images.slice(0, 4)) out.push({ type: 'image_url', image_url: { url: `data:${b.type || 'image/jpeg'};base64,${await toB64(b)}` } });
  return out;
}

function orParse(text) {
  const j = extractJson(text);
  if (!j) throw new LoupeError('bad_output');
  return j;
}

/** Free-request allowance for this key (GET /key). Cached for engineStatus. */
export async function openrouterLimits() {
  const key = loadKeys().openrouter;
  if (!key) return null;
  const r = await fetchJson(`${OR_BASE}/key`, { headers: { Authorization: 'Bearer ' + key } });
  if (!r.ok) throw errorFromHttp(r.status, r.text, r.headers);
  const d = r.json?.data || {};
  const f = d.free_model_daily_requests || d.rate_limit_free || null;
  orLimits = {
    remaining: f?.remaining ?? (f?.limit != null && f?.used != null ? f.limit - f.used : null),
    limit: f?.limit ?? null,
    used: f?.used ?? null,
    credits_left: d.limit_remaining ?? null,
    is_free_tier: d.is_free_tier ?? null,
  };
  return orLimits;
}

export function openrouterStatus() {
  if (!loadKeys().openrouter) return { ready: false, reason: 'Add an OpenRouter key in Settings.' };
  return orLimits ? { ready: true, limits: { remaining: orLimits.remaining } } : { ready: true };
}

export function createOpenrouterEngine(settings = {}) {
  const model = settings?.model?.openrouter || OPENROUTER_MODELS[0];
  const live = !!settings?.live;
  const ask = async (image, prompt, schema, schemaName, opts) =>
    orParse((await orCallChain(orKey(), model, [{ type: 'text', text: prompt }, ...(await orImageParts([image]))], { schema, schemaName, signal: opts.signal })).text);
  return {
    ...plainMulti('openrouter', {
      detect: async (image, opts) => ask(await shrink(image, 1536), autoPrompt(opts), AUTO_DETECT_SCHEMA, 'pieces', opts),
      read: async (crop, opts) => ask(await shrink(crop, 1024), identifyPrompt({ ...opts, kind: 'auto' }), IDENTIFY_SCHEMA, 'identify', opts),
    }),
    id: 'openrouter',
    label: 'OpenRouter',
    caps: { grounding: live, boxes: true },

    async appraise(images, opts = {}, onStage) {
      const key = orKey();
      const imgs = await orImageParts(images || []);
      const wantLive = opts.live ?? live;
      return runTwoCall({
        engine: 'openrouter', opts, onStage,
        identify: async () => {
          if (opts.seed?.engine === 'openrouter' && opts.seed.raw && imgs.length === 1) return opts.seed.raw; // v2.7: already read by scanAuto
          const r = await orCallChain(key, model, [{ type: 'text', text: identifyPrompt({ ...opts, imageCount: imgs.length }) }, ...imgs], { schema: IDENTIFY_SCHEMA, schemaName: 'identify', signal: opts.signal });
          return orParse(r.text);
        },
        price: async (a1) => {
          if (wantLive) {
            try {
              const base = model.replace(/:online$/, '');
              const r = await orCall(key, base + ':online', [{ type: 'text', text: pricePrompt(a1, { ...opts, search: true }) }], { schema: PRICE_SCHEMA, schemaName: 'price', signal: opts.signal });
              const j = orParse(r.text);
              const own = Array.isArray(j.sources) ? j.sources : [];
              const sources = [...r.sources, ...own];
              return { ...j, sources, price_basis: r.sources.length ? 'sold_listings' : 'model_estimate' };
            } catch (e) {
              if (e.code !== 'no_credits') throw e;
              // 402: fall through to a free model estimate, and tell the user.
              const r2 = await orCallChain(key, model, [{ type: 'text', text: pricePrompt(a1, { ...opts, search: false }) }], { schema: PRICE_SCHEMA, schemaName: 'price', signal: opts.signal });
              return { ...orParse(r2.text), sources: [], price_basis: 'model_estimate', notice: 'no_credits' };
            }
          }
          const r = await orCallChain(key, model, [{ type: 'text', text: pricePrompt(a1, { ...opts, search: false }) }], { schema: PRICE_SCHEMA, schemaName: 'price', signal: opts.signal });
          return { ...orParse(r.text), sources: [], price_basis: 'model_estimate' };
        },
      }).finally(() => { openrouterLimits().catch(() => {}); });
    },

    async scanTray(image, opts = {}) {
      const key = orKey();
      const r = await orCallChain(key, model, [{ type: 'text', text: trayPrompt(opts) }, ...(await orImageParts([image]))], { schema: TRAY_SCHEMA, schemaName: 'tray', signal: opts.signal });
      return normalizeTray(orParse(r.text), { currency: opts.currency, engine: 'openrouter' });
    },

    /** Checks the key with GET /key (free, no model call) and reports today's free requests. */
    async test() {
      if (!loadKeys().openrouter) return { ok: false, error: 'Add an OpenRouter key first.' };
      try {
        const l = await openrouterLimits();
        return { ok: true, model, limits: l };
      } catch (e) {
        return { ok: false, error: e.code === 'bad_key' ? 'Key rejected. Check it and test again.' : e.message };
      }
    },
  };
}
