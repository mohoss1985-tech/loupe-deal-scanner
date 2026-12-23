// engine/precise.js (Builder P). Precise pipeline through the Loupe Worker (keys stay server side):
// identify (Gemini reads the photo) -> candidates (Numista catalogue, the USER confirms) -> prices (Numista by grade,
// face-value rule, eBay asking prices when configured) -> verdict (computeDeal in main.js).
// v2.4: watches (no free catalogue) -> /market: real web prices, each with its source URL; the deal math uses that range.
// v2.7: scanAuto finds every piece in one photo. One piece -> its reading is handed to appraise() as opts.seed. Several ->
// each is read from its own full-resolution crop (4 per call), its date zoomed (10 per call), then priced by this same
// appraise(), so a coin in a crowd and a coin alone follow the same rules. opts.batch = no questions, few searches.
// Extra opts: confirm(candidates, {clues, photo}) -> Promise<candidate|null>   (null = "None of these")
import { LoupeError, toB64, shrink, cropBox, fetchJson, errorFromHttp } from '../lib/util.js';
import { normalize, stagePartial, normalizeTray } from '../lib/schema.js';
import { cleanPieces, newItem, itemValue, cropItems, dropItems, failItem, sizeHints, tellItems, runPool, chunksOf, MULTI_TEXT } from '../lib/multi.js';
import { valueFromGrades, gradeFromText, NUMISTA_GRADE_LABEL, resolveYear, confusableYears, CIRCULATED_GRADES } from '../lib/numis.js';

/** Deployed Worker. Update after `npx wrangler deploy` prints the URL. */
export const PRECISE_API = 'https://loupe-api.mohoss1985.workers.dev';
/** Sellers ask more than things sell for; asking-based values are discounted by this factor. */
export const PRECISE_ASK_DISCOUNT = 0.85;

async function prCall(path, init = {}) {
  const r = await fetchJson(PRECISE_API + path, init);
  if (r.ok) return r.json || {};
  const code = r.json?.error;
  if (r.status === 501 && code === 'not_configured') return { not_configured: true, message: r.json?.message };
  // v2.6: the month's free catalogue calls are used up. Not an error: the photo reading stays, only the price is missing.
  if (code === 'catalogue_quota') return { quota: true, message: r.json?.message };
  if (r.status === 429 || code === 'rate_limited') {
    const s = Number(r.headers?.get?.('retry-after')) || 60;
    throw new LoupeError('rate_limited', r.json?.message || `Free limit reached. Try again in ${s} s.`, s);
  }
  if (r.status === 404 && code === 'not_found') return null;
  if (r.status === 403 && code === 'forbidden_origin') throw new LoupeError('cors', 'This page is not allowed to use the Loupe server.');
  if (code === 'upstream_auth') throw new LoupeError('network', 'The Loupe server key was refused. The owner needs to renew it.');
  if (r.json?.message) throw new LoupeError(r.status >= 500 ? 'network' : 'bad_output', r.json.message);
  throw errorFromHttp(r.status, r.text, r.headers);
}

const prQs = (o) => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

function prMoney(n, cur) {
  try { return new Intl.NumberFormat('en', { style: 'currency', currency: cur, minimumFractionDigits: n < 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n); }
  catch { return `${n} ${cur}`; }
}

/** Catalogue words for a recognised design: "50 cents" + Kennedy -> "half dollar kennedy". */
export function prDesignQuery(clues, design) {
  const usd = clues.face_currency === 'USD', v = Number(clues.face_value);
  if (usd && v === 1 && /walking liberty/i.test(design)) return '1 dollar silver eagle'; // same design; the 1916-1947 coin is a half
  const unit = usd ? { 0.5: 'half dollar', 0.25: 'quarter', 0.1: 'dime', 0.05: '5 cents' }[v] : null;
  return `${unit || clues.denomination || ''} ${design}`;
}

export function preciseStatus() {
  return TARGET === 'artifact'
    ? { ready: false, reason: 'Precise mode runs on the GitHub Pages version (the Claude page cannot reach the Loupe server).' }
    : { ready: true };
}

const PR_CROPS = 4, PR_DATES = 10;       // pictures per AI call: 20 pieces = 1 + 5 + 2 calls, under the 10 a minute
const PR_AUTO_WATCHES = 2, PR_TAP_WATCHES = 4; // new watch searches (2 credits each) per photo, and per "read the rest"
const PR_KEEP_MS = 10 * 60 * 1000;

export function createPreciseEngine(settings = {}) {
  // Catalogue answers are kept for a few minutes: ten identical coins cost one lookup.
  const kept = new Map();
  let compsOff = false; // eBay is not set up on the server: ask once, not once per coin
  function lookup(path, signal) {
    const hit = kept.get(path);
    if (hit && Date.now() - hit.at < PR_KEEP_MS && (hit.done || hit.signal === signal)) return hit.p;
    const e = { at: Date.now(), signal, done: false, p: prCall(path, { signal }) };
    kept.set(path, e);
    if (kept.size > 300) kept.delete(kept.keys().next().value);
    e.p.then((r) => { if (r?.quota) kept.delete(path); else e.done = true; }, () => { if (kept.get(path) === e) kept.delete(path); });
    return e.p;
  }
  const post = (body, signal) => prCall('/identify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify(body) });
  const picture = async (blob, max) => { const s = await shrink(blob, max); return { mime: s.type || 'image/jpeg', data: await toB64(s) }; };

  /** Read the pieces of one photo from their crops, 4 per call, then zoom every date. Sets seed, kind, name or a final status. */
  async function readMany(items, opts, tell, sizes) {
    const todo = items.filter((x) => x.status === 'reading');
    let halted = false;
    await runPool(chunksOf(todo, PR_CROPS), 3, async (part) => {
      if (halted) { for (const it of part) Object.assign(it, { status: 'waiting', wait: 'read', message: MULTI_TEXT.limit_read }); return tell(); }
      try {
        const images = [];
        for (const it of part) images.push(await picture(it.crop, 1024));
        const r = await post({ mode: 'crops', images, notes: opts.notes || '' }, opts.signal);
        part.forEach((it, i) => {
          const c = (r?.crops || []).find((x) => Number(x.n) === i + 1);
          if (!c) return Object.assign(it, { status: 'error', message: MULTI_TEXT.failed });
          if (c.is_item === false) return Object.assign(it, { status: 'unsure', gone: true });
          if (!['watch', 'coin', 'banknote'].includes(c.category)) return Object.assign(it, { status: 'unsure', message: MULTI_TEXT.unread });
          it.kind = c.category;
          if (c.readable === false || !c.name) return Object.assign(it, { status: 'unsure', message: MULTI_TEXT.small });
          it.seed = { engine: 'precise', clues: c, model: r.model || null };
          // no year in the name until the date rules have had their say
          it.name = c.category === 'watch' ? c.name : c.name.replace(/,?\s*\b(1[5-9]|20)\d\d\b/g, '').trim() || null;
          it.status = 'pricing';
        });
      } catch (e) { for (const it of part) if (failItem(it, e, false)) halted = true; }
      tell();
    });
    if (sizes) sizeHints(todo.filter((x) => x.seed).map((x) => ({ box_2d: x.box_2d, clues: x.seed.clues, size: sizes.get(x.id) })));
    dropItems(items, (x) => x.gone);
    tell();
    return async () => { // the dates, once all pieces are known: one call instead of one per coin
      const dated = todo.filter((x) => x.seed && x.kind !== 'watch' && /\d{4}/.test(x.seed.clues.year || '') && Array.isArray(x.seed.clues.date_box) && x.seed.clues.date_box.length === 4);
      await runPool(halted ? [] : chunksOf(dated, PR_DATES), 2, async (part) => {
        try {
          const zooms = [], images = [];
          for (const it of part) { const z = await cropBox(it.crop, it.seed.clues.date_box, { pad: 0.6, min: 768, max: 1200 }); zooms.push(z); images.push(await picture(z, 768)); }
          const r = await post({ mode: 'dates', images }, opts.signal);
          part.forEach((it, i) => {
            const d = (r?.reads || []).find((x) => Number(x.n) === i + 1);
            if (d) { it.seed.reads = [d]; it.seed.zoom = zooms[i]; }
          });
        } catch (e) { if (e?.code === 'aborted') throw e; } // no close look: the year stays "to confirm", never a fact
      });
    };
  }

  /** Appraisal -> the item's final state, in plain words. */
  function settle(it, a) {
    const c = a.clues || {}, yearSeen = ['read', 'confirmed'].includes(a.fields?.year?.status);
    if (a.fields && !yearSeen && a.name) a.name = a.name.replace(/,?\s*\b(1[5-9]|20)\d\d\b/g, '').trim() || null; // an open year is never part of the name
    Object.assign(it, { analysis: a, name: a.name, value: itemValue(a), wait: undefined, status: 'done', message: null });
    if (['watch', 'coin', 'banknote'].includes(a.category)) it.kind = a.category;
    else return Object.assign(it, { status: 'unsure', value: null, message: MULTI_TEXT.unread });
    if (it.kind === 'watch') {
      if (a.market_waiting) return Object.assign(it, { status: 'waiting', wait: 'price', message: a.market_waiting === 'limit' ? MULTI_TEXT.limit_price : MULTI_TEXT.tap_price });
      if (!c.maker) return Object.assign(it, { status: 'unsure', message: MULTI_TEXT.no_maker });
      if (!it.value) it.message = String(a.market?.message || a.summary || MULTI_TEXT.no_price).replace(/\s*Use the searches below( or scan again later)?\./, '');
      return it;
    }
    if (!a.catalogue) return Object.assign(it, { status: 'unsure', message: a.quota_out ? a.summary : !c.country ? MULTI_TEXT.flip : a.fields?.year?.status === 'none' ? MULTI_TEXT.flip_date : a.match_count ? MULTI_TEXT.pick : MULTI_TEXT.no_match });
    it.group = `${a.catalogue.id}:${a.year_check ? '' : a.catalogue.issue?.year || ''}`;
    const yc = a.year_check;
    // the year picks the type, so an open year means the type is open too: name only what is certain
    if (yc && !yc.same) return Object.assign(it, { name: (a.name || '').replace(/\s*\([^)]*\)/g, '') || null, status: 'unsure', message: `The date could be ${yc.options.join(' or ')}, and the value depends on it. Tap to choose the year.` });
    if (yc) it.message = `The date could be ${yc.options.join(' or ')}. The value is the same.`;
    if (!it.value) it.message = a.summary || MULTI_TEXT.no_price;
    return it;
  }

  /** Price everything that was read, 3 at a time. A limit stops new lookups and leaves the rest waiting. */
  async function priceMany(list, opts, batch, tell) {
    await runPool(list, 3, async (it) => {
      if (batch.halted) { Object.assign(it, { status: 'waiting', wait: 'price', message: MULTI_TEXT.limit_price }); return tell(); }
      it.status = 'pricing'; it.message = null; tell();
      try {
        settle(it, await engine.appraise([it.crop], { ...opts, kind: it.kind, ask: null, confirm: undefined, confirmYear: undefined, year: undefined, seed: it.seed, batch }));
      } catch (e) { if (failItem(it, e, true)) batch.halted = true; }
      tell();
    });
  }

  async function runMany(items, opts, watches, sizes) {
    const tell = () => tellItems(opts.onItems, items);
    const batch = { left: watches, searches: new Map(), halted: false };
    const early = items.filter((x) => x.status === 'pricing'); // read earlier, only the price is missing
    const dates = await readMany(items, opts, tell, sizes);
    const fresh = items.filter((x) => x.status === 'pricing' && !early.includes(x));
    // watches have no date to zoom, so they do not wait for it
    await Promise.all([
      priceMany([...early, ...fresh.filter((x) => x.kind === 'watch')], opts, batch, tell),
      dates().then(() => priceMany(fresh.filter((x) => x.kind !== 'watch'), opts, batch, tell)),
    ]);
    return items;
  }

  const engine = {
    id: 'precise',
    label: 'Precise (catalogue)',
    caps: { grounding: true, boxes: true, confirm: true },

    async appraise(images, opts = {}, onStage = () => {}) {
      const signal = opts.signal;
      const check = () => { if (signal?.aborted) throw new LoupeError('aborted'); };
      const currency = opts.currency || settings.currency || 'EUR';
      const nopts = { currency, engine: 'precise', ask: opts.ask ?? null, kind: opts.kind };

      // 1. identify: Gemini reads text, date, country, denomination, maker, reference, and the coin's physical clues.
      let photos = (images || []).slice(0, 4);
      const readPhotos = async (list) => {
        const imgs = [];
        for (const b of list.slice(0, 4)) {
          const s = await shrink(b, 1024);
          imgs.push({ mime: s.type || 'image/jpeg', data: await toB64(s) });
        }
        check();
        const r = await prCall('/identify', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
          body: JSON.stringify({ images: imgs, kind: opts.kind && opts.kind !== 'auto' ? opts.kind : '', notes: opts.notes || '' }),
        });
        check();
        if (r?.not_configured) throw new LoupeError('network', r.message || 'The Loupe server is not set up yet.');
        return r;
      };
      const seed = opts.seed?.engine === 'precise' && opts.seed.clues && photos.length === 1 ? opts.seed : null; // v2.7: already read
      let idr = seed ? { clues: { ...seed.clues }, model: seed.model } : await readPhotos(photos);
      let clues = idr?.clues || {};
      let category = ['coin', 'banknote', 'watch'].includes(clues.category) ? clues.category
        : (['coin', 'banknote', 'watch'].includes(opts.kind) ? opts.kind : 'other');
      let grade = clues.numista_grade || gradeFromText(clues.condition_grade, clues.condition_pct);
      let year = String(clues.year || '').match(/\d{4}/)?.[0] || '';

      // 1b. v2.5 year you can trust. Tiny digits are the main misread (2008 read as 2003 on a 1024 px frame), so the coin
      // is cropped from the FULL-resolution photo and read again, then the date itself is zoomed and read a third time;
      // all reads must agree at >= 90 %. Still unsure -> the user taps the year (chips); Loupe never states a guessed year.
      const readCrop = async (blob, mode) => {
        try {
          const r = await prCall('/identify', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
            body: JSON.stringify({ mode, images: [{ mime: 'image/jpeg', data: await toB64(blob) }] }),
          });
          check();
          return r?.read || null;
        } catch (e) { if (e?.code === 'aborted') throw e; return null; } // a busy reader never blocks the scan
      };
      const confirmed = (y) => ({ year: y, sure: true, status: 'confirmed', confidence: 1, options: [y] });
      let yearInfo = { year: year || null, sure: !!year, status: year ? 'read' : 'none', confidence: null, options: year ? [year] : [] };
      let yearZoom = null;
      const reads = [clues];
      const askYear = async (info) => {
        if (typeof opts.confirmYear !== 'function' || !info.options.length) return null;
        const y = await opts.confirmYear({ options: info.options, zoom: yearZoom || photos[0] || null, confidence: info.confidence, suspect: info.suspect || null, signal });
        check();
        return /^\d{4}$/.test(String(y || '')) ? String(y) : null;
      };
      if (category === 'coin' || category === 'banknote') {
        const given = String(opts.year || '').match(/^\d{4}$/)?.[0];
        if (given) yearInfo = confirmed(given);
        else {
          // v2.7: in a group a year counts only with its place on the coin; a model can "know" a year from the design
          if (opts.batch && !(Array.isArray(clues.date_box) && clues.date_box.length === 4)) reads[0] = { ...clues, year: '', year_alternatives: [] };
          else if (seed?.reads?.some((r) => /\d{4}/.test(r.year || ''))) { reads.push(...seed.reads); yearZoom = seed.zoom || null; }
          else if (opts.batch) reads[0] = { ...clues, year_confidence: Math.min(0.8, +clues.year_confidence || 0) }; // no close look yet: not a fact
          else if (clues.item_box && photos[0] instanceof Blob) {
            try {
              const coin = await cropBox(photos[0], clues.item_box, { pad: 0.08, min: 1024, max: 1600 });
              const r2 = await readCrop(coin, 'read');
              if (r2) {
                reads.push(r2); yearZoom = coin;
                for (const k of ['mint_mark', 'legend', 'country']) if (!clues[k] && r2[k]) clues[k] = r2[k];
                // always zoom the date when it was located: models say "95 %" on blurry digits, so a closer look is the check
                if (Array.isArray(r2.date_box) && r2.date_box.length === 4) {
                  const d = await cropBox(coin, r2.date_box, { pad: 0.6, min: 768, max: 1200 });
                  const r3 = await readCrop(d, 'date');
                  if (r3) { reads.push(r3); yearZoom = d; }
                }
              }
            } catch (e) { if (e?.code === 'aborted') throw e; }
          }
          const ri = resolveYear(reads);
          yearInfo = ri.year ? { ...ri, status: ri.sure ? 'read' : 'unsure' } : { year: null, sure: false, status: 'none', confidence: 0, options: [] };
          if (yearInfo.status === 'unsure') { const y = await askYear(yearInfo); if (y) yearInfo = confirmed(y); }
        }
        year = yearInfo.year || '';
      }

      // 2. candidates: real catalogue entries only, filtered by every clue (country, year, metal, outline, size).
      // Exactly one fits -> exact match, no picker. Still ambiguous -> the picker, whose main action is "Flip the coin".
      let quotaMsg = '';
      let chosen = null, noDesign = false, candidates = [], hidden = false, exact = false, why = '', candParams = null;
      for (let round = 0; round < 3 && (category === 'coin' || category === 'banknote') && (clues.search_query || clues.denomination); round++) {
        hidden = clues.denomination_visible === false;
        const euroCoin = clues.face_currency === 'EUR' || /\beuro/i.test(clues.denomination || '');
        // v2.7: a recognised design ("Morgan") has one value, printed or not, and finds its entry directly
        const design = euroCoin ? '' : String(clues.design || '').replace(/[^\p{L}\d ]/gu, ' ').trim();
        if (design && !noDesign) hidden = false;
        const q = design && !noDesign ? [...new Set(prDesignQuery(clues, design).trim().toLowerCase().split(/\s+/))].join(' ')
          : hidden ? String(clues.search_query || clues.denomination).replace(/[\d.,]+/g, ' ').replace(/\s+/g, ' ').trim() : (clues.search_query || clues.denomination);
        candParams = {
          q, design: design && !noDesign ? 1 : '', category, country: clues.country, year, hint: hidden ? clues.denomination : '', wide: hidden ? 1 : '',
          metal: clues.metal, edge: clues.edge, notches: clues.notches || '', size: clues.size_mm || '',
          value: !hidden && clues.face_value ? clues.face_value : '', cur: clues.face_currency,
        };
        const cr = await lookup('/candidates?' + prQs(candParams), signal);
        check();
        if (cr?.quota) quotaMsg = cr.message;
        candidates = cr?.candidates || [];
        exact = !!cr?.exact && candidates.length > 0;
        why = cr?.why || '';
        if (!candidates.length && design && !noDesign && !cr?.quota) { noDesign = true; round--; continue; } // no such name in the catalogue: the usual search
        if (!candidates.length) break;
        if (exact) { chosen = candidates[0]; break; }
        if (typeof opts.confirm !== 'function') { chosen = !opts.batch && !hidden && candidates[0].score >= 0.85 ? candidates[0] : null; break; } // v2.7: in a group nobody confirms, so only an exact match counts
        const pick = await opts.confirm(candidates, { clues, photo: photos[0] || null, hidden, why, canFlip: category === 'coin' && round < 2 && photos.length < 4 });
        check();
        if (pick && pick.flip instanceof Blob) {
          // Merge both photos: the reader sees the national side (country, year) and the value side together.
          const prev = clues;
          photos = [...photos, pick.flip].slice(0, 4);
          idr = await readPhotos(photos);
          clues = idr?.clues || {};
          for (const k of ['country', 'year', 'metal', 'edge', 'notches', 'size_mm', 'mint_mark']) {
            if ((clues[k] == null || clues[k] === '' || clues[k] === 'unknown' || clues[k] === 0) && prev[k]) clues[k] = prev[k];
          }
          if (!['coin', 'banknote'].includes(clues.category)) clues.category = category;
          grade = clues.numista_grade || grade;
          if (yearInfo.status !== 'confirmed') {
            const ri = resolveYear([...reads, clues]);
            if (ri.year) yearInfo = { ...ri, status: ri.sure ? 'read' : 'unsure' };
            year = yearInfo.year || year;
          }
          continue;
        }
        chosen = pick || null;
        break;
      }

      const base = {
        category,
        name: chosen ? `${chosen.title}, ${chosen.issuer}${year ? ', ' + year : ''}` : (clues.name || 'Unidentified piece'),
        maker_or_issuer: chosen?.issuer || clues.issuer_or_maker || null,
        origin: chosen?.issuer || clues.country || null,
        year_or_period: year || (chosen?.min_year ? `${chosen.min_year}–${chosen.max_year ?? ''}` : clues.era || null),
        reference: clues.reference || (category === 'watch' ? null : clues.model) || null, // a model name is not a reference number
        confidence: chosen ? 'high' : (clues.confidence || 'low'),
        confidence_pct: chosen ? Math.max(exact ? 95 : 85, +clues.confidence_pct || 0) : (clues.confidence_pct ?? null),
        item_box: clues.item_box,
        checks: clues.checks || [],
        condition_grade: NUMISTA_GRADE_LABEL[grade] || clues.condition_grade || null,
        condition_pct: clues.condition_pct ?? null,
        condition_notes: clues.condition_notes || [],
        authenticity_checks: clues.authenticity_checks || [],
        photos_to_add: exact ? [] : (clues.photos_to_add || []),
      };
      const a1 = normalize(base, nopts);
      onStage('identify', stagePartial(a1, 'identify'));
      onStage('originality', stagePartial(a1, 'originality'));
      onStage('condition', stagePartial(a1, 'condition'));

      // 3. prices: Numista by grade (+ face-value rule) and eBay asking prices, in parallel.
      const compsQ = chosen ? `${chosen.title} ${chosen.issuer || ''} ${year}`.trim() : (clues.search_query || clues.name || '');
      const wantMarket = !chosen && (category === 'watch' || (category === 'other' && clues.issuer_or_maker));
      const marketQs = wantMarket ? prQs({
        kind: category, brand: clues.issuer_or_maker, model: clues.model, ref: clues.reference, caliber: clues.caliber, era: clues.era,
        condition: clues.condition_grade, name: clues.name, currency,
      }) : '';
      const fromSet = /\b(bu|b\.u\.|proof|set|coffret|fdc|uncirculated|unc|mint set)\b/i.test(opts.notes || '');
      const priceOf = async (cand, yr) => {
        if (!cand) return null;
        const p = await lookup('/prices?' + prQs({ type: cand.id, year: yr, currency, set: fromSet ? 1 : '', mint: clues.mint_mark }), signal);
        check();
        if (p?.quota) quotaMsg = p.message;
        if (!p || p.quota) return null;
        return { pr: p, v: valueFromGrades(p.prices, grade, p.face, p.currency, { set_issue: !!p.issue?.set, from_set: fromSet }), cand, yr };
      };
      const findExact = async (yr, seen = {}) => {
        if (!candParams) return null;
        const cr = await lookup('/candidates?' + prQs({ ...candParams, year: yr }), signal);
        check();
        seen.never = !!candParams.design && !!cr && !cr.quota && !(cr.candidates || []).some((x) => x.fits); // this design was not struck that year
        return cr?.exact && cr.candidates?.[0] ? cr.candidates[0] : null;
      };
      let marketWaiting = null; // 'tap' | 'limit': a watch in a crowd whose search was not spent
      const findMarket = async () => {
        if (!opts.batch) return prCall('/market?' + marketQs, { signal }).catch(() => null);
        const { batch } = opts;
        if (!batch.searches.has(marketQs)) batch.searches.set(marketQs, (async () => { // the same watch twice = one search
          const free = await prCall('/market?' + marketQs + '&peek=1', { signal });
          if (free?.status !== 'not_cached') return free;
          if (batch.left <= 0) return 'tap';
          batch.left--;
          return prCall('/market?' + marketQs, { signal });
        })().catch((e) => (e?.code === 'rate_limited' ? 'limit' : null)));
        const m = await batch.searches.get(marketQs);
        if (typeof m !== 'string') return m;
        marketWaiting = m;
        return null;
      };
      const sidePromise = Promise.all([
        compsOff ? { not_configured: true } : compsQ ? prCall('/comps?' + prQs({ q: compsQ, kind: category, currency }), { signal }).then((r) => { if (r?.not_configured) compsOff = true; return r; }).catch(() => null) : null,
        marketQs ? findMarket() : null,
      ]);
      sidePromise.catch(() => {}); // a failure in the catalogue part must not leave this one unhandled
      let P = chosen ? await priceOf(chosen, year) : null;
      // A worn coin whose year was only struck for BU/Proof sets: the year is almost surely misread (France 20c: 2003
      // exists only in sets, 2008 circulated). Ask, and never price the worn coin from a set issue.
      if (P && P.pr.year_sets_only && yearInfo.status === 'read' && CIRCULATED_GRADES.includes(grade || 'vf') && !fromSet) {
        const opts2 = [...new Set([year, ...(yearInfo.options || []), ...confusableYears(year)])].filter(Boolean);
        yearInfo = { ...yearInfo, sure: false, status: 'unsure', suspect: 'sets_only', options: opts2.slice(0, 4) };
        const y = await askYear(yearInfo);
        if (y) {
          yearInfo = confirmed(y);
          if (y !== year) { year = y; const c = await findExact(y); chosen = c || chosen; P = c ? await priceOf(c, y) : null; exact = !!c && exact; }
        }
      }
      // Still unsure: price only if every possible year gives the same value (and say so); else withhold the price.
      let yearCheck = null;
      if (yearInfo.status === 'unsure' && chosen) {
        const results = [];
        for (const y of yearInfo.options.slice(0, 3)) {
          const seen = {};
          const c = y === year ? chosen : await findExact(y, seen);
          if (seen.never) continue;
          const r = !c ? null : (y === year && P ? P : await priceOf(c, y));
          results.push({ year: y, title: c?.title || null, mid: r?.v?.mid ?? null, currency: r?.pr?.currency || null, sets_only: !!r?.pr?.year_sets_only });
        }
        const same = results.length > 0 && results.every((x) => x.mid != null && x.mid === results[0].mid && x.currency === results[0].currency);
        yearInfo = { ...yearInfo, options: results.map((x) => x.year) };
        yearCheck = { options: yearInfo.options, same, results, suspect: yearInfo.suspect || null };
        // the catalogue rules out every other reading: a Kennedy half dollar dated 1954 does not exist
        if (exact && results.length === 1 && results[0].year === year && !yearInfo.suspect) { yearInfo = { ...yearInfo, sure: true, status: 'read' }; yearCheck = null; }
      }
      const pr = P?.pr || null;
      const [comps, market] = await sidePromise;
      check();
      const liveComps = comps && !comps.not_configured && comps.n != null ? comps : null;

      let low = null, mid = null, high = null, basis = 'none', summary, hint = null;
      const sources = [];
      let face = null;
      if (pr) {
        face = pr.face || null;
        const v = P.v;
        const withheld = yearCheck && !yearCheck.same;
        if (v.mid != null && !withheld) { low = v.low; mid = v.mid; high = v.high; basis = v.basis === 'face_value' ? 'face_value' : 'catalogue'; }
        sources.push({ title: `Numista: ${pr.type?.title || chosen.title} (${pr.type?.issuer || chosen.issuer})`, url: pr.source?.url || chosen.url });
        if (basis === 'face_value') {
          const fv = prMoney(face.value, face.currency || currency);
          summary = `Face value: ${fv}. Everyday circulation coin in a worn grade, worth its face value whatever the issue. Pay no more than face value.`;
          hint = `Pay no more than face value (${fv}).`;
        } else if (basis === 'catalogue') {
          const pg = v.price_grade || v.grade;
          summary = `Catalogue value at ${NUMISTA_GRADE_LABEL[pg] || pg}: ${prMoney(mid, pr.currency)} (Numista price guide, not a sale).${v.scarce ? ' Numista lists this date well above face value even worn: a scarcer year.' : ''}`;
        } else if (withheld) {
          summary = `The date reads ${yearInfo.options.join(' or ')}, and the value depends on it. Tap the year stamped on the coin to get the price.`;
        } else summary = 'Found in the catalogue, but Numista has no price for this issue yet.';
        if (pr.melt?.value) {
          const mv = prMoney(pr.melt.value, pr.melt.currency);
          if (mid == null && !withheld) summary += ` Its ${pr.melt.metal} alone is worth ${mv} today.`;
          else if (mid != null && pr.melt.value > mid) summary += ` Its ${pr.melt.metal} alone is worth ${mv} today, more than the catalogue price: don't sell it below that.`;
        }
        if (yearCheck?.same && mid != null) summary += ` Same value for ${yearInfo.options.join(' and ')}, so the unsure year doesn't change the price.`;
      }
      if (mid == null && liveComps && liveComps.n >= 5) {
        low = Math.round(liveComps.low * PRECISE_ASK_DISCOUNT * 100) / 100;
        mid = Math.round(liveComps.median * PRECISE_ASK_DISCOUNT * 100) / 100;
        high = Math.round(liveComps.high * PRECISE_ASK_DISCOUNT * 100) / 100;
        basis = 'asking_listings';
        summary = `Based on ${liveComps.n} live listings (asking prices, not sold), lowered ${Math.round((1 - PRECISE_ASK_DISCOUNT) * 100)} % for what usually sells.`;
      }
      // Market (watches): sold results are used as they are; asking prices and mixed sets are lowered like eBay asks.
      // The range is in EUR; only used when the app currency is EUR (no silent conversion of the user's currency).
      const mk = market && market.status === 'ok' && market.mid != null ? market : null;
      let usedCur = pr?.currency || currency;
      if (mid == null && mk && (currency === 'EUR' || !liveComps)) {
        const f = mk.basis === 'sold' ? 1 : PRECISE_ASK_DISCOUNT;
        low = Math.round(mk.low * f); mid = Math.round(mk.mid * f); high = Math.round(mk.high * f);
        usedCur = mk.currency || 'EUR';
        basis = mk.basis === 'sold' ? 'market_sold' : 'market_asking';
        const sites = [...new Set(mk.sources.filter((x) => x.used !== false).map((x) => x.site).filter(Boolean))].slice(0, 3).join(', ');
        summary = basis === 'market_sold'
          ? `Based on ${mk.n} dated sales of this watch found on the web${sites ? ` (${sites})` : ''}. Each price links to its page.`
          : `Based on ${mk.n} listings of this watch${sites ? ` (${sites})` : ''}. These are asking prices, lowered ${Math.round((1 - PRECISE_ASK_DISCOUNT) * 100)} % for what usually sells.`;
      }
      if (mk) for (const x of mk.sources.slice(0, 8)) sources.push({ title: `${x.site}: ${prMoney(x.price, x.currency)} ${x.kind}${x.date ? ', ' + x.date : ''}`, url: x.url });
      if (liveComps) sources.push({ title: `eBay live listings (${liveComps.n})`, url: liveComps.source?.url });
      if (mid == null && !summary && market && market.status !== 'ok') {
        summary = market.message || 'No live prices found for this model on the web. Use the Chrono24 and eBay sold searches below to check it yourself.';
      }
      if (mid == null && !summary && marketWaiting) summary = 'The price of this watch has not been looked up yet.';
      if (mid == null && !summary && quotaMsg) {
        summary = `${quotaMsg} What the photo shows is below.`;
        const nq = [clues.denomination, clues.country, year].filter(Boolean).join(' ');
        if (nq) sources.push({ title: `Search Numista yourself: ${nq}`, url: `https://en.numista.com/catalogue/index.php?r=${encodeURIComponent(nq)}` });
      }
      if (mid == null && !summary) {
        summary = category === 'watch' || category === 'other'
          ? (comps?.not_configured ? 'Price comparisons from eBay coming soon. Watches have no free catalogue price, so no price is shown yet.' : 'Not enough live listings to price this piece.')
          : (candidates.length ? 'You did not pick a catalogue match, so no price is shown. Try another photo of both sides.' : 'No catalogue match found. Try a sharper photo of both sides.');
      }

      // v2.5 year text: a year is printed as fact only when sure (read >= 90 %, agreed) or confirmed by the user.
      const yUnsure = yearInfo.status === 'unsure';
      const yearText = yUnsure ? `${yearInfo.options.join(' or ')}?` : year;
      if (category === 'coin' || category === 'banknote') {
        const t = P?.cand || chosen;
        // unsure year and the possible years are different types (1st vs 2nd map): name only what they share
        const split = yUnsure && yearCheck && new Set(yearCheck.results.map((x) => x.title).filter(Boolean)).size > 1;
        const title = t ? (split ? t.title.replace(/\s*\([^)]*\)\s*$/, '') : t.title) : '';
        base.name = t ? `${title}, ${t.issuer}${!yUnsure && year ? ', ' + year : ''}` : (clues.name || 'Unidentified piece');
        if (yUnsure) base.name = base.name.replace(new RegExp(`,?\\s*\\b(${yearInfo.options.join('|')})\\b`, 'g'), '');
        base.year_or_period = yearText || (t?.min_year ? `${t.min_year}–${t.max_year ?? ''}` : null);
        if (yUnsure && mid == null) base.photos_to_add = ['A sharp close-up of the date', ...(base.photos_to_add || [])];
      }
      // Currency: prices stay in the piece's own currency (EUR for euro coins). An asking price typed in the app currency
      // is converted with the ECB rate the Worker sent, and the sheet shows that conversion.
      const fx = pr?.fx || (mk && usedCur === (mk.currency || 'EUR') ? market.fx : null) || null;
      let askConv = null;
      const askCur = opts.ask_currency || currency;
      if (nopts.ask != null && usedCur !== askCur && fx && fx.from === usedCur && fx.to === askCur && fx.rate > 0) {
        askConv = { value: +nopts.ask, currency: askCur, rate: fx.rate, source: fx.source, date: fx.date };
        nopts.ask = Math.round((+nopts.ask / fx.rate) * 100) / 100;
      } else if (nopts.ask != null && usedCur !== askCur) {
        askConv = { value: +nopts.ask, currency: askCur, rate: null }; // no rate: never compare across currencies
        nopts.ask = null;
      }
      const a = normalize({
        ...base,
        currency: usedCur,
        value_low: low, value_mid: mid, value_high: high,
        summary, negotiation_hint: hint, sources,
      }, nopts);
      a.id = a1.id; a.at = a1.at;
      a.price_basis = basis;
      a.fx = fx;
      a.ask_converted = askConv;
      a.year_check = yUnsure ? { ...(yearCheck || { options: yearInfo.options, same: false }), confidence: yearInfo.confidence } : null;
      // What came from the photo reader (read) vs confirmed by the user vs the catalogue match.
      a.fields = (category === 'coin' || category === 'banknote') ? {
        year: yearInfo.year || yUnsure ? { value: yUnsure ? null : year, status: yearInfo.status, confidence: yearInfo.confidence ?? null, options: yearInfo.options || [], suspect: yearInfo.suspect || null } : { value: null, status: 'none' },
        country: { value: clues.country || null, status: 'read' },
        denomination: { value: chosen ? chosen.title : clues.denomination || null, status: chosen ? (exact ? 'matched' : 'picked') : 'read' },
      } : null; // 'catalogue' | 'face_value' | 'asking_listings' | 'market_sold' | 'market_asking' | 'market_guide' | 'none'
      a.market = market && !market.not_configured && ['ok', 'few', 'none'].includes(market.status) ? market : null;
      a.face_value = face && face.applies ? { value: face.value, currency: face.currency, text: face.text } : null;
      a.catalogue = pr ? { ...pr.type, issue: yUnsure ? null : pr.issue, checked_at: pr.checked_at, grade, exact, why, mint_status: pr.mint_status || null, mints: pr.mints || [] } : null; // no issue year while the year is unsure
      a.melt = pr?.melt || null;
      a.quota_out = !!quotaMsg;
      a.match_exact = !!(chosen && exact);
      a.match_count = candidates.length;
      a.market_waiting = marketWaiting;
      a.grade_prices = pr ? { currency: pr.currency, prices: pr.prices, grade, price_grade: P?.v?.price_grade || null, set_issue: !!pr.issue?.set } : null;
      a.comps = liveComps;
      a.comps_status = comps?.not_configured ? 'not_configured' : (liveComps ? 'ok' : 'none');
      a.clues = { country: clues.country || null, denomination: clues.denomination || null, year: clues.year || null, legend: clues.legend || null, metal: clues.metal || null, edge: clues.edge || null, mint_mark: clues.mint_mark || null,
        maker: clues.issuer_or_maker || null, watch_model: clues.model || null, reference: clues.reference || null, caliber: clues.caliber || null, era: clues.era || null, model: idr?.model || null };
      onStage('resale', stagePartial(a, 'resale'));
      return a;
    },

    /** v2.7, DESIGN_SPEC §8. An older Worker answers this mode with a normal reading: that becomes a single scan. */
    async scanAuto(image, opts = {}) {
      const check = () => { if (opts.signal?.aborted) throw new LoupeError('aborted'); };
      const kind = opts.kind && opts.kind !== 'auto' ? opts.kind : '';
      const body = { mode: 'auto', kind, notes: opts.notes || '', images: [await picture(image, 1536)] };
      let r = await post(body, opts.signal);
      check();
      if (r?.pieces && !r.pieces.length && r.count > 1) { // it saw many and listed none: ask for the clearest ones
        r = await post({ ...body, focus: true }, opts.signal);
        check();
        if (cleanPieces(r?.pieces).pieces.length < 2) throw new LoupeError('bad_output', 'Too many pieces to tell apart. Move closer and take up to 20 at a time.');
      }
      if (r?.not_configured) throw new LoupeError('network', r.message || 'The Loupe server is not set up yet.');
      const { pieces, more } = cleanPieces(r?.pieces || (r?.clues?.item_box ? [{ kind: r.clues.category, box_2d: r.clues.item_box }] : []));
      const left = Math.max(more, r?.count > 20 ? r.count - pieces.length : 0); // the count is the model's: shown as "more", never as a fact about value
      const items = pieces.map(newItem);
      if (items.length < 2) {
        if (items[0] && r?.clues) items[0].seed = { engine: 'precise', clues: { ...r.clues, item_box: r.clues.item_box || items[0].box_2d }, model: r.model || null };
        return { mode: 'single', items, more: 0 };
      }
      tellItems(opts.onItems, items);
      const sizes = await cropItems(image, items);
      check();
      for (const it of items) if (it.status === 'found') it.status = 'reading';
      tellItems(opts.onItems, items);
      await runMany(items, opts, PR_AUTO_WATCHES, sizes);
      // the boxes of a crop reading belong to the crop, so a last one standing is read again on the full photo
      if (items.length < 2 && !left) return { mode: 'single', items: items.map(({ seed, ...x }) => x), more: 0 };
      return { mode: 'multi', items: items.map((x) => ({ ...x })), more: left };
    },

    async scanItem(item, opts = {}) {
      const it = { ...item, message: null };
      const tell = () => tellItems(opts.onItem && ((l) => opts.onItem(l[0])), [it]);
      if (opts.photo) { it.crop = opts.photo; it.seed = undefined; }
      if (!it.crop) return Object.assign(it, { status: 'error', message: MULTI_TEXT.failed });
      it.status = it.seed ? 'pricing' : 'reading'; tell();
      try {
        const { photo, onItem, ...rest } = opts;
        const a = await engine.appraise([it.crop], { ...rest, kind: it.kind === 'unknown' ? rest.kind : it.kind, seed: it.seed },
          (stage, p) => { if (stage === 'identify' && it.status === 'reading') { it.name = p.name; it.status = 'pricing'; tell(); } });
        return settle(it, a);
      } catch (e) { failItem(it, e, !!it.seed); return it; }
    },

    async scanItems(list, opts = {}) {
      const items = list.map((x) => ({ ...x }));
      for (const it of items) if (['waiting', 'error', 'found'].includes(it.status) && it.crop) Object.assign(it, { status: it.seed ? 'pricing' : 'reading', message: null });
      tellItems(opts.onItems, items);
      return runMany(items, opts, PR_TAP_WATCHES);
    },

    async scanTray(image, opts = {}) {
      const s = await shrink(image, 1280);
      const r = await prCall('/identify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: opts.signal,
        body: JSON.stringify({ mode: 'tray', images: [{ mime: s.type || 'image/jpeg', data: await toB64(s) }] }),
      });
      return normalizeTray(r?.tray || {}, { currency: opts.currency, engine: 'precise' });
    },

    async test() {
      try {
        const h = await prCall('/health');
        if (!h?.ok) return { ok: false, error: 'The Loupe server did not answer.' };
        return { ok: !!(h.numista && h.gemini), model: `Numista ${h.numista ? '✓' : '✗'} · Gemini ${h.gemini ? '✓' : '✗'} · eBay ${h.ebay ? '✓' : 'not set up'}` };
      } catch (e) { return { ok: false, error: e.message }; }
    },
  };
  return engine;
}
