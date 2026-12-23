// lib/util.js (Builder B). Plain helpers shared by every module. No dependencies.
globalThis.TARGET ??= 'pages';

const UTIL_ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** HTML-escape any value (null/undefined -> ''). */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => UTIL_ESC_MAP[c]);
}

/** Currency format, whole units. null/NaN -> '—'. */
export function fmt(n, cur) {
  if (n == null || n === '' || isNaN(n)) return '—';
  const c = cur || 'USD';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: c, maximumFractionDigits: 0 }).format(+n);
  } catch {
    return Math.round(+n) + ' ' + c;
  }
}

export function clamp(n, a, b) {
  return Math.min(b, Math.max(a, n));
}

function utilLoadImage(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => { URL.revokeObjectURL(u); res(im); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new LoupeError('bad_output', 'Could not read that image')); };
    im.src = u;
  });
}

function utilCanvasBlob(c, q = 0.85) {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new LoupeError('bad_output', 'Could not read image'))), 'image/jpeg', q));
}

/** Shrink an image Blob/File so its longest side is <= max. Always returns a JPEG Blob. */
export async function shrink(blob, max = 1400) {
  const im = await utilLoadImage(blob);
  const s = Math.min(1, max / Math.max(im.naturalWidth || im.width, im.naturalHeight || im.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((im.naturalWidth || im.width) * s));
  c.height = Math.max(1, Math.round((im.naturalHeight || im.height) * s));
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return utilCanvasBlob(c, 0.85);
}

/** Blob -> base64 string (no data: prefix). */
export function toB64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(new LoupeError('bad_output', 'Could not read image'));
    r.readAsDataURL(blob);
  });
}

/** Square-ish thumbnail as a JPEG data URL (longest side = size). */
export async function thumb(blob, size = 160) {
  const im = await utilLoadImage(blob);
  const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height;
  const s = Math.min(1, size / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

/** Tolerant JSON extraction from model text: fenced blocks, prose around it, trailing commas. */
export function extractJson(text) {
  if (text == null) return null;
  if (typeof text === 'object') return text;
  let t = String(text).trim();
  const tryParse = (s) => {
    try { return JSON.parse(s); } catch {}
    try { return JSON.parse(s.replace(/,\s*([}\]])/g, '$1')); } catch {}
    return null;
  };
  const direct = tryParse(t);
  if (direct && typeof direct === 'object') return direct;
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    const f = tryParse(fence[1].trim());
    if (f && typeof f === 'object') return f;
  }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) {
    const o = tryParse(t.slice(a, b + 1));
    if (o && typeof o === 'object') return o;
  }
  return null;
}

/** Crop box_2d [ymin,xmin,ymax,xmax] (0-1000) out of an image, with padding (default 6 %). Returns a JPEG Blob.
 * v2.5 opts: {pad, min, max}: the crop's longest side is scaled to at least `min` and at most `max` pixels, so small
 * digits (a coin's date) reach the reader big enough. Always crop from the FULL-resolution photo. */
export async function cropBox(blob, box_2d, opts = {}) {
  if (!Array.isArray(box_2d) || box_2d.length !== 4) return blob;
  return (await utilCrop(await utilLoadImage(blob), box_2d, opts)).blob;
}

/** v2.7: many boxes from one photo, decoded once. -> [{blob, px, mean}] in order; px = longest side of the box in real photo pixels, mean = geometric mean of its sides.
 * One after the other: a phone has no memory for twenty large canvases at once. */
export async function cropMany(blob, boxes, opts = {}) {
  const im = await utilLoadImage(blob), out = [];
  for (const b of boxes) out.push(await utilCrop(im, b, opts));
  return out;
}

async function utilCrop(im, box_2d, opts) {
  const pad = opts.pad ?? 0.06;
  const W = im.naturalWidth || im.width, H = im.naturalHeight || im.height;
  let [y0, x0, y1, x1] = box_2d.map((v) => clamp(+v || 0, 0, 1000) / 1000);
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (x1 < x0) [x0, x1] = [x1, x0];
  const px = Math.round(Math.max((x1 - x0) * W, (y1 - y0) * H)), mean = Math.sqrt((x1 - x0) * W * (y1 - y0) * H);
  const dx = (x1 - x0) * pad, dy = (y1 - y0) * pad;
  x0 = clamp(x0 - dx, 0, 1); x1 = clamp(x1 + dx, 0, 1);
  y0 = clamp(y0 - dy, 0, 1); y1 = clamp(y1 + dy, 0, 1);
  const sw = Math.max(1, Math.round((x1 - x0) * W)), sh = Math.max(1, Math.round((y1 - y0) * H));
  let k = 1;
  const long = Math.max(sw, sh);
  if (opts.min && long < opts.min) k = opts.min / long;
  if (opts.max && long * k > opts.max) k = opts.max / long;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(im, Math.round(x0 * W), Math.round(y0 * H), sw, sh, 0, 0, c.width, c.height);
  return { blob: await utilCanvasBlob(c, 0.92), px, mean };
}

/** Every engine error is a LoupeError.
 * code: no_key|bad_key|rate_limited|no_credits|cors|network|bad_output|aborted|not_granted
 * retryAfter: seconds (rate_limited only), or null. */
export class LoupeError extends Error {
  constructor(code, message, retryAfter = null) {
    super(message || LOUPE_ERROR_TEXT[code] || 'Something went wrong.');
    this.name = 'LoupeError';
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Default microcopy per code (DESIGN_SPEC §4.7). UI may override. */
export const LOUPE_ERROR_TEXT = {
  no_key: 'Add a key in Settings, or use the demo.',
  bad_key: 'Key rejected. Check it and test again.',
  rate_limited: 'Free limit reached. Try again in a moment.',
  no_credits: 'Live prices need credits. Showing a model estimate.',
  cors: "Couldn't reach the engine. Check your connection.",
  network: "Couldn't reach the engine. Check your connection.",
  bad_output: 'The answer came back incomplete.',
  aborted: 'Scan cancelled.',
  not_granted: 'Claude is not allowed on this page for you.',
};

/** Seconds to wait, from Retry-After / X-RateLimit-Reset headers or a Google RetryInfo body. */
function utilRetryAfter(headers, body) {
  const h = (k) => { try { return headers?.get?.(k); } catch { return null; } };
  const ra = h('retry-after');
  if (ra && !isNaN(+ra)) return Math.max(1, Math.round(+ra));
  if (ra) { const t = Date.parse(ra); if (t) return Math.max(1, Math.round((t - Date.now()) / 1000)); }
  const reset = h('x-ratelimit-reset');
  if (reset && !isNaN(+reset)) {
    const v = +reset > 1e12 ? (+reset - Date.now()) / 1000 : +reset > 1e9 ? +reset - Date.now() / 1000 : +reset;
    if (v > 0 && v < 86400 * 2) return Math.round(v);
  }
  const m = String(body || '').match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  if (m) return Math.max(1, Math.round(+m[1]));
  return null;
}

/** HTTP status + body -> LoupeError with the spec's codes. */
export function errorFromHttp(status, bodyText = '', headers = null) {
  const body = String(bodyText || '');
  if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid|invalid api key|No auth credentials|User not found/i.test(body)) {
    return new LoupeError('bad_key');
  }
  if (status === 402) return new LoupeError('no_credits');
  if (status === 429) {
    const s = utilRetryAfter(headers, body);
    return new LoupeError('rate_limited', s ? `Free limit reached. Try again in ${s} s.` : 'Free limit reached. Try again later.', s);
  }
  if (status === 408 || status >= 500) return new LoupeError('network', "The engine is busy. Try again.");
  return new LoupeError('bad_output', `The engine refused the request (${status}).`);
}

/** fetch() that maps failures to LoupeError and returns {status, ok, text, json, headers}. */
export async function fetchJson(url, init = {}) {
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (e?.name === 'AbortError' || init.signal?.aborted) throw new LoupeError('aborted');
    throw new LoupeError(typeof navigator !== 'undefined' && navigator.onLine === false ? 'network' : 'cors');
  }
  let text = '';
  try { text = await res.text(); } catch (e) {
    if (init.signal?.aborted) throw new LoupeError('aborted');
    throw new LoupeError('network');
  }
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, text, json, headers: res.headers };
}
