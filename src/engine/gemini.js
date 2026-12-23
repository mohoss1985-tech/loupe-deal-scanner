// engine/gemini.js (Builder B). Gemini REST from the browser with the user's own key (localStorage only).
// Two calls: (1) identify with a JSON schema + box_2d, no tools; (2) grounded pricing with google_search, no schema
// (schema + search together is undocumented), parsed with extractJson. Citations from groundingMetadata.
import { LoupeError, toB64, shrink, extractJson, errorFromHttp, fetchJson } from '../lib/util.js';
import { IDENTIFY_SCHEMA, AUTO_DETECT_SCHEMA, TRAY_SCHEMA, normalizeTray } from '../lib/schema.js';
import { identifyPrompt, autoPrompt, pricePrompt, trayPrompt } from '../lib/prompts.js';
import { loadKeys } from '../lib/settings.js';
import { runTwoCall } from '../lib/run.js';
import { plainMulti } from '../lib/multi.js';

const GEM_BASE = 'https://generativelanguage.googleapis.com/v1beta';
/** Checked 2026-12-21 on aistudio.google.com/docs/models: all support Google Search grounding. */
export const GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-helium', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-4-neon'];

// Which structured-output field this API accepts ('responseJsonSchema' | 'responseSchema' | 'none').
let gemSchemaMode = 'responseJsonSchema';
let gemWorkingModel = null;

async function gemCall(key, model, parts, { schema = null, search = false, signal } = {}) {
  const generationConfig = { temperature: 0.2 };
  if (schema && gemSchemaMode !== 'none') {
    generationConfig.responseMimeType = 'application/json';
    generationConfig[gemSchemaMode] = schema;
  }
  const body = { contents: [{ role: 'user', parts }], generationConfig };
  if (search) body.tools = [{ google_search: {} }];
  const r = await fetchJson(`${GEM_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
    signal,
  });
  if (!r.ok) {
    // Older/newer API without responseJsonSchema: step down once, then retry.
    if (r.status === 400 && schema && /responseJsonSchema|response_json_schema|Unknown name|schema/i.test(r.text) && gemSchemaMode !== 'none') {
      gemSchemaMode = gemSchemaMode === 'responseJsonSchema' ? 'responseSchema' : 'none';
      return gemCall(key, model, parts, { schema, search, signal });
    }
    const err = r.status === 404 ? new LoupeError('bad_output', `Model ${model} is not available.`) : errorFromHttp(r.status, r.text, r.headers);
    err.status = r.status;
    throw err;
  }
  const cand = r.json?.candidates?.[0];
  const text = (cand?.content?.parts || []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
  if (!text) throw new LoupeError('bad_output', cand?.finishReason === 'SAFETY' ? 'The engine declined this photo.' : undefined);
  const sources = (cand?.groundingMetadata?.groundingChunks || [])
    .map((c) => ({ title: c.web?.title || c.web?.domain || c.web?.uri, url: c.web?.uri }))
    .filter((s) => s.url);
  return { text, sources };
}

/** Try the chosen model, then the rest of the chain on 404 (model renamed or retired). */
async function gemCallChain(key, preferred, parts, o) {
  const chain = [...new Set([gemWorkingModel, preferred, ...GEMINI_MODELS].filter(Boolean))];
  let last;
  for (const m of chain) {
    try {
      const out = await gemCall(key, m, parts, o);
      gemWorkingModel = m;
      return { ...out, model: m };
    } catch (e) {
      last = e;
      if (e.status !== 404) throw e;
    }
  }
  throw last || new LoupeError('bad_output');
}

function gemKey() {
  const k = loadKeys().gemini;
  if (!k) throw new LoupeError('no_key');
  return k;
}

async function gemImageParts(images) {
  const out = [];
  for (const b of images.slice(0, 4)) out.push({ inline_data: { mime_type: b.type || 'image/jpeg', data: await toB64(b) } });
  return out;
}

export function geminiStatus() {
  return loadKeys().gemini ? { ready: true } : { ready: false, reason: 'Add a Gemini key in Settings.' };
}

export function createGeminiEngine(settings = {}) {
  const model = settings?.model?.gemini || GEMINI_MODELS[0];
  const ask = async (image, prompt, schema, opts) => {
    const r = await gemCallChain(gemKey(), model, [{ text: prompt }, ...(await gemImageParts([image]))], { schema, signal: opts.signal });
    const j = extractJson(r.text);
    if (!j) throw new LoupeError('bad_output');
    return j;
  };
  return {
    ...plainMulti('gemini', {
      detect: async (image, opts) => ask(await shrink(image, 1536), autoPrompt(opts), AUTO_DETECT_SCHEMA, opts),
      read: async (crop, opts) => ask(await shrink(crop, 1024), identifyPrompt({ ...opts, kind: 'auto' }), IDENTIFY_SCHEMA, opts),
    }),
    id: 'gemini',
    label: 'Gemini',
    caps: { grounding: true, boxes: true },

    async appraise(images, opts = {}, onStage) {
      const key = gemKey();
      const imgParts = await gemImageParts(images || []);
      return runTwoCall({
        engine: 'gemini', opts, onStage,
        identify: async () => {
          if (opts.seed?.engine === 'gemini' && opts.seed.raw && imgParts.length === 1) return opts.seed.raw; // v2.7: already read by scanAuto
          const r = await gemCallChain(key, model, [{ text: identifyPrompt({ ...opts, imageCount: imgParts.length }) }, ...imgParts], { schema: IDENTIFY_SCHEMA, signal: opts.signal });
          const j = extractJson(r.text);
          if (!j) throw new LoupeError('bad_output');
          return j;
        },
        price: async (a1) => {
          const r = await gemCallChain(key, model, [{ text: pricePrompt(a1, { ...opts, search: true }) }], { search: true, signal: opts.signal });
          const j = extractJson(r.text) || {};
          const own = Array.isArray(j.sources) ? j.sources.filter((s) => /^https:\/\//.test(s?.url || '')) : [];
          const sources = [...r.sources, ...own].slice(0, 10);
          return { ...j, sources, price_basis: r.sources.length ? 'sold_listings' : 'model_estimate' };
        },
      });
    },

    async scanTray(image, opts = {}) {
      const key = gemKey();
      const parts = [{ text: trayPrompt(opts) }, ...(await gemImageParts([image]))];
      const r = await gemCallChain(key, model, parts, { schema: TRAY_SCHEMA, signal: opts.signal });
      const j = extractJson(r.text);
      if (!j) throw new LoupeError('bad_output');
      return normalizeTray(j, { currency: opts.currency, engine: 'gemini' });
    },

    /** Lists models with the key; reports the first chain model the key can use. */
    async test() {
      const key = loadKeys().gemini;
      if (!key) return { ok: false, error: 'Add a Gemini key first.' };
      try {
        const r = await fetchJson(`${GEM_BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
        if (!r.ok) {
          const e = errorFromHttp(r.status, r.text, r.headers);
          return { ok: false, error: e.code === 'bad_key' ? 'Key rejected. Check it and test again.' : e.message };
        }
        const names = new Set((r.json?.models || []).map((m) => String(m.name).replace(/^models\//, '')));
        const usable = [model, ...GEMINI_MODELS].find((m) => names.has(m));
        if (usable) gemWorkingModel = usable;
        return { ok: true, model: usable || model, models: [...names].filter((n) => /^gemini/.test(n)) };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },
  };
}
