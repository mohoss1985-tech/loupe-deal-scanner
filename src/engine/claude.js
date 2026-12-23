// engine/claude.js (Builder B). Claude artifact runtime: window.claude.use('sample').
// The artifact must declare {sample:{images:true, webSearch:true}} (plus db, assets) via declare_capabilities.
import { LoupeError, shrink } from '../lib/util.js';
import { normalizeTray } from '../lib/schema.js';
import { identifyPrompt, autoPrompt, pricePrompt, trayPrompt } from '../lib/prompts.js';
import { runTwoCall } from '../lib/run.js';
import { plainMulti } from '../lib/multi.js';

let claudeSampleP = null;
let claudeSample = undefined; // undefined = not resolved yet, null = unavailable
let claudeLimits = null;

/** Resolve the sample capability once (memoized). null when this view can't use Claude. */
export function claudeSampleReady() {
  if (!claudeSampleP) {
    const c = globalThis.window?.claude;
    claudeSampleP = !c?.use
      ? Promise.resolve(null)
      : Promise.resolve(c.use('sample')).then(async (s) => {
          claudeSample = s || null;
          if (s?.limits) { try { claudeLimits = await s.limits(); } catch { claudeLimits = null; } }
          return claudeSample;
        }, () => (claudeSample = null));
  }
  return claudeSampleP;
}

/** Sync status for engineStatus('claude'). */
export function claudeStatus() {
  const has = !!globalThis.window?.claude?.use;
  if (!has) return { ready: false, reason: 'Open this page in Claude to use Claude.' };
  claudeSampleReady();
  if (claudeSample === null) return { ready: false, reason: 'Scanning needs Claude, which is not available in this view.' };
  if (claudeLimits && !claudeLimits.images) return { ready: false, reason: 'Image scanning is not available for your account here.' };
  return { ready: true };
}

function claudeErr(e) {
  if (e instanceof LoupeError) return e;
  const code = e?.code;
  switch (code) {
    case 'cancelled': return new LoupeError('aborted');
    case 'rate_limited':
      return new LoupeError('rate_limited', e?.reason === 'usage_limit' ? 'Your Claude usage limit is reached. Try again later.' : 'Too many scans right now. Try again in 60 s.', e?.reason === 'usage_limit' ? null : 60);
    case 'images_unavailable': return new LoupeError('not_granted', 'Image scanning is not available for your account here.');
    case 'session_expired': return new LoupeError('not_granted', 'Sign in to Claude again, then retry.');
    case 'not_granted': case 'sampling_disabled': case 'not_declared': case 'capability_disabled': case 'capability_removed':
      return new LoupeError('not_granted');
    case 'invalid_json': case 'empty_completion': case 'refused': return new LoupeError('bad_output');
    case 'image_rejected': return new LoupeError('bad_output', 'That photo could not be read. Try another one.');
    case 'upstream_error': return new LoupeError('network');
    default: return new LoupeError('bad_output', e?.message || undefined);
  }
}

async function claudeJson(prompt, options) {
  const s = await claudeSampleReady();
  if (!s) throw new LoupeError('not_granted', 'Scanning needs Claude, which is not available in this view.');
  try {
    return await s.json(prompt, options);
  } catch (e) {
    throw claudeErr(e);
  }
}

export function createClaudeEngine(settings = {}) {
  claudeSampleReady();
  const tier = 'default';
  return {
    id: 'claude',
    label: 'Claude',
    caps: { grounding: true, boxes: true },
    ...plainMulti('claude', {
      detect: async (image, opts) => claudeJson(autoPrompt(opts), { images: [await shrink(image, 1536)], modelTier: tier, signal: opts.signal }),
      read: async (crop, opts) => claudeJson(identifyPrompt({ ...opts, kind: 'auto' }), { images: [await shrink(crop, 1024)], modelTier: tier, signal: opts.signal }),
    }),

    async appraise(images, opts = {}, onStage) {
      await claudeSampleReady();
      const max = claudeLimits?.images?.maxCount || 4;
      const imgs = (images || []).slice(0, max);
      const search = !!claudeLimits?.webSearch;
      return runTwoCall({
        engine: 'claude', opts, onStage,
        identify: async () => (opts.seed?.engine === 'claude' && opts.seed.raw && imgs.length === 1) ? opts.seed.raw : claudeJson(identifyPrompt({ ...opts, imageCount: imgs.length }), { images: imgs, modelTier: tier, signal: opts.signal }),
        price: async (a1) => {
          const raw = await claudeJson(pricePrompt(a1, { ...opts, search }), { webSearch: search, modelTier: tier, signal: opts.signal });
          const hasSources = Array.isArray(raw?.sources) && raw.sources.some((x) => /^https:\/\//.test(x?.url || ''));
          return { ...raw, price_basis: search && hasSources ? 'sold_listings' : 'model_estimate' };
        },
      });
    },

    async scanTray(image, opts = {}) {
      const raw = await claudeJson(trayPrompt(opts), { images: [image], modelTier: tier, signal: opts.signal });
      return normalizeTray(raw, { currency: opts.currency, engine: 'claude' });
    },

    async test() {
      const s = await claudeSampleReady();
      if (!s) return { ok: false, error: 'Claude is not available in this view.' };
      if (claudeLimits && !claudeLimits.images) return { ok: false, error: 'Image scanning is not available for your account here.' };
      return { ok: true, model: 'Claude (' + tier + (claudeLimits?.webSearch ? ', web search' : '') + ')' };
    },
  };
}
