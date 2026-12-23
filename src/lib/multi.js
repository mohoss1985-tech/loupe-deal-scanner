// lib/multi.js (v2.7). Several pieces in one photo: pure helpers shared by every engine's scanAuto and by tools/check.mjs.
// No DOM, no fetch. Item and scanAuto: DESIGN_SPEC §8 "Data contract added in v2.7".
import { clamp, cropMany, LoupeError } from './util.js';
import { normalize } from './schema.js';
import { EURO_COIN_SPECS, euroValuesFromPhysical } from './numis.js';

/** Pieces processed per photo; anything beyond is only counted (`more`). */
export const MULTI_MAX = 20;
export const MULTI_KINDS = ['watch', 'coin', 'banknote', 'unknown'];
/** Plain words shown on an item. The UI prints them as they are. */
export const MULTI_TEXT = {
  small: 'Too small or blurry to read. Take a closer photo of this one.',
  no_maker: 'No maker’s name is readable. Take a closer photo of the dial, or of the open case back.',
  unread: 'Loupe could not tell what this is. Take a closer photo of this one.',
  no_match: 'Not found in the catalogue. Take a closer photo, both sides if you can.',
  flip: 'This side does not show which country it is from. Turn it over and take a photo of the other side.',
  flip_date: 'This side shows no readable date. Turn it over, or take a closer photo of the date.',
  pick: 'Several catalogue entries fit. Tap to choose the right one.',
  no_price: 'No sourced price found for this one.',
  no_source: 'This engine has no price source for several pieces. Use the Precise engine for prices.',
  tap_price: 'Tap to look up prices for this watch.',
  tap_read: 'Tap to read this one.',
  limit_read: 'The free reading limit is reached for now. Wait a minute, then tap to read this one.',
  limit_price: 'The free lookup limit is reached for now. Wait a minute, then tap to get the price.',
  failed: 'This one did not work. Tap to try again.',
};

/** [ymin,xmin,ymax,xmax] in 0-1000, ordered, or null. Unlike normBox there is no 2 % minimum: on a full table a coin
 *  covers less than 1 % of the photo. Only slivers (under 1.2 % of a side) are dropped. */
export function pieceBox(b) {
  if (!Array.isArray(b) || b.length !== 4) return null;
  let [y0, x0, y1, x1] = b.map(Number);
  if (![y0, x0, y1, x1].every(Number.isFinite)) return null;
  if (Math.max(y0, x0, y1, x1) <= 1) [y0, x0, y1, x1] = [y0, x0, y1, x1].map((v) => v * 1000);
  [y0, x0, y1, x1] = [y0, x0, y1, x1].map((v) => Math.round(clamp(v, 0, 1000)));
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (x1 < x0) [x0, x1] = [x1, x0];
  return y1 - y0 < 12 || x1 - x0 < 12 ? null : [y0, x0, y1, x1];
}

const mlArea = (b) => (b[2] - b[0]) * (b[3] - b[1]);
const mlInter = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const mlSameKind = (a, b) => a.kind === b.kind || a.kind === 'unknown' || b.kind === 'unknown';

/**
 * One box per piece. Rules, in this order:
 *  - a box that holds two or more others of its own kind is a box around the group: dropped;
 *  - two boxes with IoU > 0.6 are the same piece, whatever the kind says;
 *  - a box at least 85 % inside another of the same kind is a part of it (the dial of a watch): dropped.
 * A coin lying on a banknote stays (other kind), and so do two coins that overlap by half (IoU about 0.33).
 */
export function dedupePieces(list) {
  const inside = (a, b) => mlInter(a.box_2d, b.box_2d) / mlArea(a.box_2d) >= 0.85;
  const same = (a, b) => { const i = mlInter(a.box_2d, b.box_2d); return i / (mlArea(a.box_2d) + mlArea(b.box_2d) - i) > 0.6; };
  let l = list.filter((p) => {
    const held = list.filter((q) => q !== p && !same(p, q) && mlArea(q.box_2d) < mlArea(p.box_2d) * 0.6 && inside(q, p) && mlSameKind(p, q));
    const apart = held.filter((q, i) => !held.slice(0, i).some((r) => same(q, r) || inside(q, r) || inside(r, q)));
    // parts of one piece cover little of it; members of a group fill it
    return !(apart.length >= 2 && apart.reduce((s, q) => s + mlArea(q.box_2d), 0) >= mlArea(p.box_2d) * 0.35);
  });
  l = l.slice().sort((a, b) => mlArea(b.box_2d) - mlArea(a.box_2d));
  const out = [];
  for (const p of l) if (!out.some((q) => same(p, q) || (mlSameKind(p, q) && inside(p, q)))) out.push(p);
  return out;
}

/** Left to right, then top to bottom: pieces whose middles are within half a piece height share a row. */
export function readingOrder(list) {
  const cy = (p) => (p.box_2d[0] + p.box_2d[2]) / 2;
  const hs = list.map((p) => p.box_2d[2] - p.box_2d[0]).sort((a, b) => a - b);
  const tol = (hs[Math.floor(hs.length / 2)] || 0) / 2;
  const rows = [];
  for (const p of list.slice().sort((a, b) => cy(a) - cy(b))) {
    const r = rows[rows.length - 1];
    if (r && cy(p) - r.y <= tol) r.list.push(p); else rows.push({ y: cy(p), list: [p] });
  }
  return rows.flatMap((r) => r.list.sort((a, b) => a.box_2d[1] - b.box_2d[1]));
}

/** Detector answer -> {pieces:[{kind, box_2d}] in reading order, more}. Over the limit, the biggest (easiest to read) stay. */
export function cleanPieces(raw, max = MULTI_MAX) {
  const all = dedupePieces((Array.isArray(raw) ? raw : []).map((p) => ({
    kind: MULTI_KINDS.includes(p?.kind) ? p.kind : p?.kind === 'note' ? 'banknote' : 'unknown', box_2d: pieceBox(p?.box_2d ?? p?.box),
  })).filter((p) => p.box_2d)); // sorted by size
  return { pieces: readingOrder(all.slice(0, max)), more: Math.max(0, all.length - max) };
}

let mlSerial = 0;
/** A fresh Item (§8). */
export function newItem(piece, i) {
  return { id: `m${Date.now().toString(36)}-${++mlSerial}`, label: i + 1, box_2d: piece.box_2d, kind: piece.kind, status: 'found', name: null, crop: null, analysis: null, value: null, message: null };
}

const ML_SOURCED = ['catalogue', 'face_value', 'asking_listings', 'market_sold', 'market_asking'];
/** Appraisal -> Item.value. Null unless the range came from a real source with a page: a model estimate never passes. */
export function itemValue(a) {
  if (!a || a.value_mid == null || !ML_SOURCED.includes(a.price_basis)) return null;
  let source = null, checked = null;
  if (a.price_basis === 'catalogue' || a.price_basis === 'face_value') { source = { name: 'Numista', url: a.catalogue?.url || a.sources?.[0]?.url }; checked = a.catalogue?.checked_at; }
  else if (a.price_basis === 'asking_listings') { source = { name: 'eBay', url: a.comps?.source?.url }; checked = a.comps?.checked_at; }
  else { const s = (a.market?.sources || []).find((x) => x.used !== false && x.url); source = s ? { name: s.site, url: s.url } : null; checked = a.market?.checked_at; }
  if (!/^https:\/\//.test(source?.url || '')) return null;
  return { low: a.value_low ?? a.value_mid, mid: a.value_mid, high: a.value_high ?? a.value_mid, currency: a.currency, basis: a.price_basis, source, checked_at: checked || null };
}

/** Run fn over list, at most n at a time. fn handles its own errors; a throw (abort) stops everything. */
export async function runPool(list, n, fn) {
  let i = 0;
  const worker = async () => { while (i < list.length) { const x = list[i++]; await fn(x); } };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker));
}

/** [1..n] -> chunks of at most size. */
export function chunksOf(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Call a UI callback with copies; a bug in the page never breaks a scan. */
export function tellItems(fn, items) {
  try { fn?.(items.map((x) => ({ ...x }))); } catch (e) { console.error(e); }
}

/** Cut every piece out of the full-resolution photo. Under 48 real pixels nothing can be read: say so, spend nothing.
 * -> Map(id -> size in photo pixels) for sizeHints. */
export async function cropItems(image, items) {
  const crops = await cropMany(image, items.map((x) => x.box_2d), { pad: 0.1, min: 768, max: 1600 });
  items.forEach((it, i) => {
    it.crop = crops[i].blob;
    if (crops[i].px < 48) Object.assign(it, { status: 'unsure', message: MULTI_TEXT.small });
  });
  return new Map(items.map((it, i) => [it.id, crops[i].mean]));
}

/**
 * Euro coins lying together measure each other. The national side of a 10, 20 or 50 cent coin shows no value, and the
 * outline that tells them apart is easy to misread. The nearest three coins with a printed value give mm per pixel here;
 * if the value deduced from the outline is more than 8 % off in size, the outline is dropped and Loupe asks instead.
 * list: [{box_2d, clues, size}], clues are changed in place. Needs two printed values, else it does nothing.
 */
export function sizeHints(list) {
  const mm = (v) => EURO_COIN_SPECS.find((s) => Math.abs(s.value - v) < 1e-9)?.mm;
  const euro = list.filter((x) => x.clues?.category === 'coin' && x.clues.face_currency === 'EUR' && x.size > 0);
  const refs = euro.filter((x) => x.clues.denomination_visible === true && mm(x.clues.face_value)).map((x) => ({ ...x, scale: mm(x.clues.face_value) / x.size }));
  if (refs.length < 2) return;
  const mid = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  for (const x of euro) {
    const c = x.clues, [y, z] = mid(x.box_2d);
    if (c.denomination_visible !== false) continue;
    const near = refs.map((r) => { const [a, b] = mid(r.box_2d); return { s: r.scale, d: Math.hypot(a - y, b - z) }; }).sort((a, b) => a.d - b.d).slice(0, 3).map((r) => r.s).sort((a, b) => a - b);
    const size = x.size * (near.length === 3 ? near[1] : (near[0] + near[1]) / 2);
    const v = euroValuesFromPhysical({ metal: c.metal, edge: c.edge, notches: c.notches }).values;
    c.size_mm = Math.round(size * 10) / 10;
    c.size_reference = 'other euro coins in the photo';
    if (v?.length === 1 && Math.abs(mm(v[0]) - size) / mm(v[0]) > 0.08) { c.edge = 'unknown'; c.notches = 0; c.denomination = ''; }
  }
}

/** Drop what turned out to be no piece at all and close the gaps in the labels. Ids stay. Changes the array in place. */
export function dropItems(items, isGone) {
  for (let i = items.length - 1; i >= 0; i--) if (isGone(items[i])) items.splice(i, 1);
  items.forEach((it, i) => { it.label = i + 1; });
}

/** Any error except a cancel becomes the item's own status: one bad item never fails the batch. -> true when a limit was hit. */
export function failItem(it, e, read) {
  if (e?.code === 'aborted') throw e;
  const limited = e?.code === 'rate_limited';
  Object.assign(it, limited
    ? { status: 'waiting', wait: read ? 'price' : 'read', message: read ? MULTI_TEXT.limit_price : MULTI_TEXT.limit_read }
    : { status: 'error', message: MULTI_TEXT.failed });
  return limited;
}

const ML_AUTO_READS = 8; // the user's own free key: read this many by themselves, the rest on a tap

/**
 * scanAuto, scanItem and scanItems for the engines that ask a model directly (own key, or inside Claude). They have no
 * catalogue, so every value stays null and says why.
 * detect(image, opts) -> {pieces, single}; read(crop, opts) -> identify JSON.
 */
export function plainMulti(engine, { detect, read }) {
  const check = (o) => { if (o.signal?.aborted) throw new LoupeError('aborted'); };
  async function readOne(it, opts) {
    const raw = await read(it.crop, opts);
    check(opts);
    const { currency, kind } = opts, cat = raw?.category;
    if (!raw?.name || !['watch', 'coin', 'banknote'].includes(cat)) return Object.assign(it, { status: 'unsure', wait: undefined, message: MULTI_TEXT.unread });
    const a = normalize(raw, { currency, engine, kind });
    a.value_low = a.value_mid = a.value_high = null;
    a.price_basis = 'none'; a.summary = MULTI_TEXT.no_source;
    return Object.assign(it, { kind: cat, status: 'done', name: a.name, analysis: a, value: null, wait: undefined, message: MULTI_TEXT.no_source });
  }
  async function readAll(items, opts, max) {
    let halted = false, n = 0;
    await runPool(items.filter((x) => ['found', 'waiting', 'error'].includes(x.status)), 2, async (it) => {
      if (halted || n >= max) Object.assign(it, { status: 'waiting', wait: 'read', message: halted ? MULTI_TEXT.limit_read : MULTI_TEXT.tap_read });
      else {
        n++; Object.assign(it, { status: 'reading', message: null }); tellItems(opts.onItems, items);
        try { await readOne(it, opts); } catch (e) { if (failItem(it, e, false)) halted = true; }
      }
      tellItems(opts.onItems, items);
    });
    return items;
  }
  return {
    async scanAuto(image, opts = {}) {
      const r = await detect(image, opts);
      check(opts);
      const { pieces, more } = cleanPieces(r?.pieces);
      const items = pieces.map(newItem);
      if (items.length < 2) {
        if (items[0] && r?.single?.name) items[0].seed = { engine, raw: r.single };
        return { mode: 'single', items, more: 0 };
      }
      tellItems(opts.onItems, items);
      await cropItems(image, items);
      return { mode: 'multi', items: await readAll(items, opts, ML_AUTO_READS), more };
    },
    async scanItem(item, opts = {}) {
      const it = { ...item, message: null };
      if (opts.photo) it.crop = opts.photo;
      if (!it.crop) return Object.assign(it, { status: 'error', message: MULTI_TEXT.failed });
      if (it.analysis && !opts.photo) return Object.assign(it, { status: 'done', message: MULTI_TEXT.no_source });
      it.status = 'reading'; tellItems(opts.onItem && ((l) => opts.onItem(l[0])), [it]);
      try { return await readOne(it, opts); } catch (e) { failItem(it, e, false); return it; }
    },
    scanItems: (list, opts = {}) => readAll(list.map((x) => ({ ...x })), opts, ML_AUTO_READS),
  };
}
