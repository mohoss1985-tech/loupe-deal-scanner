// lib/schema.js (Builder B). JSON schemas sent to engines + normalize/validate for every answer.
import { clamp } from './util.js';

const SC_STR = { type: 'string' };
const SC_NUM = { type: 'number' };
const SC_INT = { type: 'integer' };
const SC_STRS = { type: 'array', items: { type: 'string' } };
const SC_BOX = { type: 'array', items: { type: 'integer' }, description: '[ymin,xmin,ymax,xmax] normalised 0-1000' };

const SC_CHECK = {
  type: 'object',
  properties: {
    label: SC_STR,
    status: { type: 'string', enum: ['ok', 'warn', 'fail', 'unknown'] },
    note: SC_STR,
    box_2d: SC_BOX,
    photo: SC_INT,
  },
  required: ['label', 'status', 'note'],
};

/** Call 1: identify + originality + condition (vision, no search). */
export const IDENTIFY_SCHEMA = {
  type: 'object',
  properties: {
    category: { type: 'string', enum: ['watch', 'banknote', 'coin', 'other'] },
    name: SC_STR,
    maker_or_issuer: SC_STR,
    origin: SC_STR,
    year_or_period: SC_STR,
    reference: SC_STR,
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    confidence_pct: SC_INT,
    item_box: SC_BOX,
    checks: { type: 'array', items: SC_CHECK },
    condition_grade: SC_STR,
    condition_pct: SC_INT,
    condition_notes: SC_STRS,
    authenticity_checks: SC_STRS,
    photos_to_add: SC_STRS,
  },
  required: ['category', 'name', 'confidence', 'checks', 'condition_grade', 'condition_pct'],
};

const SC_PRICE_PROPS = {
  currency: SC_STR,
  value_low: SC_NUM,
  value_mid: SC_NUM,
  value_high: SC_NUM,
  dealer_buy_price: SC_NUM,
  private_sale_price: SC_NUM,
  retail_ask_price: SC_NUM,
  value_drivers: SC_STRS,
  where_to_sell: SC_STRS,
  negotiation_hint: SC_STR,
  summary: SC_STR,
  sources: { type: 'array', items: { type: 'object', properties: { title: SC_STR, url: SC_STR }, required: ['url'] } },
};

/** Full appraisal (single-call engines such as Claude, or the pricing half). */
export const APPRAISAL_SCHEMA = {
  type: 'object',
  properties: { ...IDENTIFY_SCHEMA.properties, ...SC_PRICE_PROPS },
  required: [...IDENTIFY_SCHEMA.required, 'value_low', 'value_mid', 'value_high'],
};

/** Pricing-only schema (Call 2). */
export const PRICE_SCHEMA = {
  type: 'object',
  properties: SC_PRICE_PROPS,
  required: ['value_low', 'value_mid', 'value_high'],
};

/** v2.7: every piece in the photo; a lone piece is also read in the same call. */
export const AUTO_DETECT_SCHEMA = {
  type: 'object',
  properties: {
    pieces: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: ['watch', 'coin', 'banknote', 'unknown'] }, box_2d: SC_BOX }, required: ['kind', 'box_2d'] } },
    single: IDENTIFY_SCHEMA,
  },
  required: ['pieces'],
};

/** Tray: many items in one photo. v2.7: no price and no score, a model's guess is not a value. */
export const TRAY_SCHEMA = {
  type: 'object',
  properties: {
    summary: SC_STR,
    currency: SC_STR,
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: SC_STR,
          guess: SC_STR,
          box_2d: SC_BOX,
          note: SC_STR,
        },
        required: ['box_2d'],
      },
    },
  },
  required: ['items'],
};

const SC_CONF_PCT = { high: 85, medium: 60, low: 30 };

function scNum(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'string') v = v.replace(/[^0-9.\-]/g, '');
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function scStr(v) {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s : null;
}
function scStrs(v) {
  if (v == null) return [];
  if (!Array.isArray(v)) v = [v];
  return v.map((x) => (typeof x === 'string' ? x.trim() : x && typeof x === 'object' ? String(x.text || x.label || x.name || '') : String(x ?? ''))).filter(Boolean);
}

/** Clamp a [ymin,xmin,ymax,xmax] box to 0-1000, fix order, drop boxes under 2 % of the area. */
export function normBox(b) {
  if (b && !Array.isArray(b) && typeof b === 'object') b = [b.ymin, b.xmin, b.ymax, b.xmax];
  if (!Array.isArray(b) || b.length !== 4) return null;
  let [y0, x0, y1, x1] = b.map((v) => scNum(v));
  if ([y0, x0, y1, x1].some((v) => v == null)) return null;
  // Some models answer 0-1 fractions: scale them up.
  if (Math.max(y0, x0, y1, x1) <= 1) { y0 *= 1000; x0 *= 1000; y1 *= 1000; x1 *= 1000; }
  [y0, x0, y1, x1] = [y0, x0, y1, x1].map((v) => Math.round(clamp(v, 0, 1000)));
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (((y1 - y0) * (x1 - x0)) / 1e6 < 0.02) return null;
  return [y0, x0, y1, x1];
}

/** Intersection over union of two [ymin,xmin,ymax,xmax] boxes (0..1). */
export function boxIoU(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return 0;
  const iy = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const ix = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = iy * ix;
  const area = (x) => Math.max(0, x[2] - x[0]) * Math.max(0, x[3] - x[1]);
  const u = area(a) + area(b) - inter;
  return u > 0 ? inter / u : 0;
}

/** True when two boxes mark the same piece/region: IoU > 0.5, or one's centre is inside the other and sizes are close. */
export function sameRegion(a, b) {
  if (boxIoU(a, b) > 0.5) return true;
  const area = (x) => Math.max(1, (x[2] - x[0]) * (x[3] - x[1]));
  const inside = (p, q) => { const cy = (p[0] + p[2]) / 2, cx = (p[1] + p[3]) / 2; return cy >= q[0] && cy <= q[2] && cx >= q[1] && cx <= q[3]; };
  const ratio = Math.min(area(a), area(b)) / Math.max(area(a), area(b));
  return ratio >= 0.5 && (inside(a, b) || inside(b, a));
}

/**
 * Group items whose box marks the same region (v2.5: one coin = one marker).
 * items: [{box_2d}|{box}] -> [{index, box, merged:[indexes]}] in input order; items without a box are skipped.
 */
export function dedupeBoxes(items, key = 'box_2d') {
  const out = [];
  (items || []).forEach((it, i) => {
    const b = normBox(it?.[key]);
    if (!b) return;
    const hit = out.find((g) => sameRegion(g.box, b));
    if (hit) hit.merged.push(i);
    else out.push({ index: i, box: b, merged: [i] });
  });
  return out;
}

/** ok = 1, warn/unknown = 0.5, fail = 0. Capped at 97: photos alone never prove 100 %. null if no checks. */
export function originalPct(checks) {
  if (!Array.isArray(checks) || !checks.length) return null;
  const w = { ok: 1, warn: 0.5, unknown: 0.5, fail: 0 };
  const s = checks.reduce((a, c) => a + (w[c?.status] ?? 0.5), 0);
  return Math.min(97, Math.round((100 * s) / checks.length));
}

/** box_2d -> CSS percentages. */
export function boxToPct(box) {
  const b = normBox(box) || (Array.isArray(box) && box.length === 4 ? box.map((v) => clamp(+v || 0, 0, 1000)) : null);
  if (!b) return null;
  const [y0, x0, y1, x1] = b;
  return { left: x0 / 10, top: y0 / 10, width: (x1 - x0) / 10, height: (y1 - y0) / 10 };
}

function scUuid() {
  try { return crypto.randomUUID(); } catch { return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
}

/** raw model output -> Appraisal. Never throws. opts: {currency, engine, ask, kind, price_basis}. */
export function normalize(raw, opts = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const confidence = ['high', 'medium', 'low'].includes(String(r.confidence).toLowerCase()) ? String(r.confidence).toLowerCase() : null;
  let confPct = scNum(r.confidence_pct);
  if (confPct != null && confPct <= 1 && confPct > 0) confPct *= 100;
  if (confPct == null && typeof r.confidence === 'number') confPct = r.confidence <= 1 ? r.confidence * 100 : r.confidence;
  if (confPct == null) confPct = confidence ? SC_CONF_PCT[confidence] : null;
  if (confPct != null) confPct = Math.round(clamp(confPct, 0, 100));

  const checks = (Array.isArray(r.checks) ? r.checks : [])
    .filter((c) => c && typeof c === 'object' && scStr(c.label))
    .slice(0, 8)
    .map((c) => ({
      label: scStr(c.label),
      status: ['ok', 'warn', 'fail', 'unknown'].includes(c.status) ? c.status : 'unknown',
      note: scStr(c.note) || '',
      box_2d: normBox(c.box_2d ?? c.box),
      photo: Number.isInteger(c.photo) ? c.photo : 0,
    }));

  let low = scNum(r.value_low), mid = scNum(r.value_mid), high = scNum(r.value_high);
  if (mid == null && low != null && high != null) mid = Math.round((low + high) / 2);
  if (low != null && high != null && low > high) [low, high] = [high, low];
  if (mid != null && low != null && mid < low) mid = low;
  if (mid != null && high != null && mid > high) mid = high;
  let condPct = scNum(r.condition_pct);
  if (condPct != null && condPct <= 1 && condPct > 0) condPct *= 100;

  const sources = (Array.isArray(r.sources) ? r.sources : [])
    .map((s) => (typeof s === 'string' ? { title: s, url: s } : { title: scStr(s?.title) || scStr(s?.url), url: scStr(s?.url || s?.uri) }))
    .filter((s) => s.url && /^https:\/\//.test(s.url))
    .slice(0, 10);

  const cat = ['watch', 'banknote', 'coin', 'other'].includes(r.category) ? r.category : (opts.kind && opts.kind !== 'auto' ? opts.kind : null);
  const basis = r.price_basis === 'sold_listings' || r.price_basis === 'model_estimate'
    ? r.price_basis : (opts.price_basis || (sources.length ? 'sold_listings' : 'model_estimate'));

  return {
    category: cat,
    name: scStr(r.name),
    maker_or_issuer: scStr(r.maker_or_issuer),
    origin: scStr(r.origin),
    year_or_period: scStr(r.year_or_period),
    reference: scStr(r.reference),
    confidence,
    confidence_pct: confPct,
    condition_grade: scStr(r.condition_grade),
    condition_notes: scStrs(r.condition_notes),
    condition_pct: condPct == null ? null : Math.round(clamp(condPct, 0, 100)),
    checks,
    original_pct: originalPct(checks),
    item_box: normBox(r.item_box),
    currency: scStr(r.currency) || opts.currency || 'USD',
    value_low: low,
    value_mid: mid,
    value_high: high,
    dealer_buy_price: scNum(r.dealer_buy_price),
    private_sale_price: scNum(r.private_sale_price),
    retail_ask_price: scNum(r.retail_ask_price),
    value_drivers: scStrs(r.value_drivers),
    authenticity_checks: scStrs(r.authenticity_checks),
    where_to_sell: scStrs(r.where_to_sell),
    photos_to_add: scStrs(r.photos_to_add),
    negotiation_hint: scStr(r.negotiation_hint),
    summary: scStr(r.summary),
    sources,
    price_basis: basis,
    illustrative: !!r.illustrative,
    notice: scStr(r.notice),
    ask: scNum(opts.ask ?? r.ask),
    deal: r.deal && typeof r.deal === 'object' ? r.deal : null,
    engine: opts.engine || scStr(r.engine) || null,
    at: scNum(r.at) || Date.now(),
    id: scStr(r.id) || scUuid(),
  };
}

/** Normalize a tray answer. Never throws. v2.7: estimates, scores and a "best" piece exist only for the demo's labelled
 * samples (opts.sample); from a model they are dropped, whatever it answers. */
export function normalizeTray(raw, opts = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const all = (Array.isArray(r.items) ? r.items : [])
    .map((it, i) => ({
      id: scStr(it?.id) || 't' + (i + 1),
      label: scStr(it?.label) || String(i + 1),
      guess: scStr(it?.guess) || scStr(it?.name) || null,
      est_low: opts.sample ? scNum(it?.est_low) : null,
      est_high: opts.sample ? scNum(it?.est_high) : null,
      score: (() => { const s = opts.sample ? scNum(it?.score) : null; return s == null ? null : clamp(s > 1 ? s / 100 : s, 0, 1); })(),
      box_2d: normBox(it?.box_2d ?? it?.box),
      best: false,
      note: scStr(it?.note) || '',
    }))
    .filter((it) => it.box_2d);
  // v2.5: the same piece boxed twice (IoU > 0.5) is one piece, one marker
  const items = dedupeBoxes(all).map((g) => all[g.index]).slice(0, 24);
  items.forEach((it, i) => { it.label = String(i + 1); });
  if (items.length && opts.sample) {
    const rank = (it) => (it.score ?? 0) * 1000 + (it.est_high ?? 0) / 1000;
    let best = items[0];
    for (const it of items) if (rank(it) > rank(best)) best = it;
    best.best = true;
  }
  return {
    items,
    summary: scStr(r.summary) || (items.length ? `${items.length} items` : 'No pieces found. Move closer and try again.'),
    currency: scStr(r.currency) || opts.currency || 'USD',
    engine: opts.engine || null,
    at: Date.now(),
  };
}

/** Light validation: tells the UI whether the answer is usable. */
export function validate(a) {
  const errors = [];
  if (!a || typeof a !== 'object') return { ok: false, errors: ['not an object'] };
  if (!a.name) errors.push('name missing');
  if (!a.category) errors.push('category missing');
  if (!Array.isArray(a.checks)) errors.push('checks missing');
  if (a.value_mid != null && a.value_low != null && a.value_mid < a.value_low) errors.push('mid below low');
  if (a.value_mid != null && a.value_high != null && a.value_mid > a.value_high) errors.push('mid above high');
  if (a.category !== 'other' && a.value_mid == null) errors.push('value_mid missing');
  return { ok: errors.length === 0, errors };
}

/** Fields each stage reveals, cumulative. Shared by every engine's onStage(stage, partial). */
export const STAGE_FIELDS = {
  identify: ['category', 'name', 'maker_or_issuer', 'origin', 'year_or_period', 'reference', 'confidence', 'confidence_pct', 'item_box', 'currency', 'ask', 'engine', 'id', 'at'],
  originality: ['checks', 'original_pct', 'authenticity_checks'],
  condition: ['condition_grade', 'condition_notes', 'condition_pct', 'photos_to_add'],
  resale: ['value_low', 'value_mid', 'value_high', 'dealer_buy_price', 'private_sale_price', 'retail_ask_price', 'value_drivers', 'where_to_sell', 'negotiation_hint', 'summary', 'sources', 'price_basis', 'illustrative', 'notice'],
};
export const STAGES = ['identify', 'originality', 'condition', 'resale'];

/** Cumulative partial Appraisal up to and including `stage`. */
export function stagePartial(a, stage) {
  const out = {};
  for (const s of STAGES) {
    for (const k of STAGE_FIELDS[s]) if (a && k in a) out[k] = a[k];
    if (s === stage) break;
  }
  return out;
}
