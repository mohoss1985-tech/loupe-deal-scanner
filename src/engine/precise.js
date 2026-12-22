// engine/precise.js (Builder P). Precise pipeline through the Loupe Worker (keys stay server side):
// identify (Gemini reads the photo) -> candidates (Numista catalogue, the USER confirms) -> prices (Numista by grade,
// face-value rule, eBay asking prices when configured) -> verdict (computeDeal in main.js).
// v2.4: watches (no free catalogue) -> /market: real web prices, each with its source URL; the deal math uses that range.
// Extra opts: confirm(candidates, {clues, photo}) -> Promise<candidate|null>   (null = "None of these")
import { LoupeError, toB64, shrink, fetchJson, errorFromHttp } from '../lib/util.js';
import { normalize, stagePartial, normalizeTray } from '../lib/schema.js';
import { valueFromGrades, gradeFromText, NUMISTA_GRADE_LABEL } from '../lib/numis.js';

/** Deployed Worker. Update after `npx wrangler deploy` prints the URL. */
export const PRECISE_API = 'https://loupe-api.mohoss1985.workers.dev';
/** Sellers ask more than things sell for; asking-based values are discounted by this factor. */
export const PRECISE_ASK_DISCOUNT = 0.85;

async function prCall(path, init = {}) {
  const r = await fetchJson(PRECISE_API + path, init);
  if (r.ok) return r.json || {};
  const code = r.json?.error;
  if (r.status === 501 && code === 'not_configured') return { not_configured: true, message: r.json?.message };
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

export function preciseStatus() {
  return TARGET === 'artifact'
    ? { ready: false, reason: 'Precise mode runs on the GitHub Pages version (the Claude page cannot reach the Loupe server).' }
    : { ready: true };
}

export function createPreciseEngine(settings = {}) {
  return {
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
      let idr = await readPhotos(photos);
      let clues = idr?.clues || {};
      let category = ['coin', 'banknote', 'watch'].includes(clues.category) ? clues.category
        : (['coin', 'banknote', 'watch'].includes(opts.kind) ? opts.kind : 'other');
      let grade = clues.numista_grade || gradeFromText(clues.condition_grade, clues.condition_pct);
      let year = String(clues.year || '').match(/\d{4}/)?.[0] || '';

      // 2. candidates: real catalogue entries only, filtered by every clue (country, year, metal, outline, size).
      // Exactly one fits -> exact match, no picker. Still ambiguous -> the picker, whose main action is "Flip the coin".
      let chosen = null, candidates = [], hidden = false, exact = false, why = '';
      for (let round = 0; round < 3 && (category === 'coin' || category === 'banknote') && (clues.search_query || clues.denomination); round++) {
        hidden = clues.denomination_visible === false;
        const q = hidden ? String(clues.search_query || clues.denomination).replace(/[\d.,]+/g, ' ').replace(/\s+/g, ' ').trim() : (clues.search_query || clues.denomination);
        const cr = await prCall('/candidates?' + prQs({
          q, category, country: clues.country, year, hint: hidden ? clues.denomination : '', wide: hidden ? 1 : '',
          metal: clues.metal, edge: clues.edge, notches: clues.notches || '', size: clues.size_mm || '',
          value: !hidden && clues.face_value ? clues.face_value : '', cur: clues.face_currency,
        }), { signal });
        check();
        candidates = cr?.candidates || [];
        exact = !!cr?.exact && candidates.length > 0;
        why = cr?.why || '';
        if (!candidates.length) break;
        if (exact) { chosen = candidates[0]; break; }
        if (typeof opts.confirm !== 'function') { chosen = !hidden && candidates[0].score >= 0.85 ? candidates[0] : null; break; }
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
          year = String(clues.year || '').match(/\d{4}/)?.[0] || year;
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
        reference: clues.reference || clues.model || null,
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
        condition: clues.condition_grade, name: clues.name,
      }) : '';
      const [pr, comps, market] = await Promise.all([
        chosen ? prCall('/prices?' + prQs({ type: chosen.id, year, currency }), { signal }) : Promise.resolve(null),
        compsQ ? prCall('/comps?' + prQs({ q: compsQ, kind: category, currency }), { signal }).catch(() => null) : Promise.resolve(null),
        marketQs ? prCall('/market?' + marketQs, { signal }).catch(() => null) : Promise.resolve(null),
      ]);
      check();
      const liveComps = comps && !comps.not_configured && comps.n != null ? comps : null;

      let low = null, mid = null, high = null, basis = 'none', summary, hint = null;
      const sources = [];
      let face = null;
      if (pr) {
        face = pr.face || null;
        const v = valueFromGrades(pr.prices, grade, face, pr.currency);
        if (v.mid != null) { low = v.low; mid = v.mid; high = v.high; basis = v.basis === 'face_value' ? 'face_value' : 'catalogue'; }
        sources.push({ title: `Numista: ${pr.type?.title || chosen.title} (${pr.type?.issuer || chosen.issuer})`, url: pr.source?.url || chosen.url });
        if (basis === 'face_value') {
          const fv = prMoney(face.value, face.currency || currency);
          summary = `Face value: ${fv}. Everyday circulation coin, worth its face value. Check the year and mint mark for rare issues.`;
          hint = `Don't pay more than face value (${fv}).`;
        } else if (basis === 'catalogue') {
          summary = `Catalogue value at ${NUMISTA_GRADE_LABEL[v.grade] || v.grade}: ${prMoney(mid, pr.currency)} (Numista price guide, not a sale).`;
        } else summary = 'Found in the catalogue, but Numista has no price for this issue yet.';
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
        const f = mk.basis === 'sold' || mk.basis === 'guide' ? 1 : PRECISE_ASK_DISCOUNT;
        low = Math.round(mk.low * f); mid = Math.round(mk.mid * f); high = Math.round(mk.high * f);
        usedCur = mk.currency || 'EUR';
        basis = mk.basis === 'sold' ? 'market_sold' : mk.basis === 'guide' ? 'market_guide' : 'market_asking';
        const sites = [...new Set(mk.sources.slice(0, 6).map((x) => x.site).filter(Boolean))].slice(0, 3).join(', ');
        summary = basis === 'market_sold'
          ? `Based on ${mk.n} sold results found on the web${sites ? ` (${sites})` : ''}. Each price links to its page.`
          : basis === 'market_guide' ? `Based on a web price guide${sites ? ` (${sites})` : ''}, not on sales.`
          : `Based on ${mk.n} web prices${sites ? ` (${sites})` : ''}, mostly asking prices, lowered ${Math.round((1 - PRECISE_ASK_DISCOUNT) * 100)} % for what usually sells.`;
      }
      if (mk) for (const x of mk.sources.slice(0, 8)) sources.push({ title: `${x.site}: ${prMoney(x.price, x.currency)} ${x.kind}${x.date ? ', ' + x.date : ''}`, url: x.url });
      if (liveComps) sources.push({ title: `eBay live listings (${liveComps.n})`, url: liveComps.source?.url });
      if (mid == null && !summary && market && market.status !== 'ok') {
        summary = 'No live prices found for this model on the web. Use the Chrono24 and eBay sold searches below to check it yourself.';
      }
      if (mid == null && !summary) {
        summary = category === 'watch' || category === 'other'
          ? (comps?.not_configured ? 'Price comparisons from eBay coming soon. Watches have no free catalogue price, so no price is shown yet.' : 'Not enough live listings to price this piece.')
          : (candidates.length ? 'You did not pick a catalogue match, so no price is shown. Try another photo of both sides.' : 'No catalogue match found. Try a sharper photo of both sides.');
      }

      const a = normalize({
        ...base,
        currency: usedCur,
        value_low: low, value_mid: mid, value_high: high,
        summary, negotiation_hint: hint, sources,
      }, nopts);
      a.id = a1.id; a.at = a1.at;
      a.price_basis = basis; // 'catalogue' | 'face_value' | 'asking_listings' | 'market_sold' | 'market_asking' | 'market_guide' | 'none'
      a.market = market && !market.not_configured && (market.status === 'ok' || market.status === 'none') ? market : null;
      a.face_value = face && face.applies ? { value: face.value, currency: face.currency, text: face.text } : null;
      a.catalogue = pr ? { ...pr.type, issue: pr.issue, checked_at: pr.checked_at, grade, exact, why } : null;
      a.match_exact = !!(chosen && exact);
      a.grade_prices = pr ? { currency: pr.currency, prices: pr.prices, grade } : null;
      a.comps = liveComps;
      a.comps_status = comps?.not_configured ? 'not_configured' : (liveComps ? 'ok' : 'none');
      a.clues = { country: clues.country || null, denomination: clues.denomination || null, year: clues.year || null, legend: clues.legend || null, metal: clues.metal || null, edge: clues.edge || null, model: idr?.model || null };
      onStage('resale', stagePartial(a, 'resale'));
      return a;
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
}
