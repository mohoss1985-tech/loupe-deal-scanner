// engine/precise.js (Builder P). Precise pipeline through the Loupe Worker (keys stay server side):
// identify (Gemini reads the photo) -> candidates (Numista catalogue, the USER confirms) -> prices (Numista by grade,
// face-value rule, eBay asking prices when configured) -> verdict (computeDeal in main.js).
// v2.4: watches (no free catalogue) -> /market: real web prices, each with its source URL; the deal math uses that range.
// Extra opts: confirm(candidates, {clues, photo}) -> Promise<candidate|null>   (null = "None of these")
import { LoupeError, toB64, shrink, cropBox, fetchJson, errorFromHttp } from '../lib/util.js';
import { normalize, stagePartial, normalizeTray } from '../lib/schema.js';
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
          if (clues.item_box && photos[0] instanceof Blob) {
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
      let chosen = null, candidates = [], hidden = false, exact = false, why = '', candParams = null;
      for (let round = 0; round < 3 && (category === 'coin' || category === 'banknote') && (clues.search_query || clues.denomination); round++) {
        hidden = clues.denomination_visible === false;
        const q = hidden ? String(clues.search_query || clues.denomination).replace(/[\d.,]+/g, ' ').replace(/\s+/g, ' ').trim() : (clues.search_query || clues.denomination);
        candParams = {
          q, category, country: clues.country, year, hint: hidden ? clues.denomination : '', wide: hidden ? 1 : '',
          metal: clues.metal, edge: clues.edge, notches: clues.notches || '', size: clues.size_mm || '',
          value: !hidden && clues.face_value ? clues.face_value : '', cur: clues.face_currency,
        };
        const cr = await prCall('/candidates?' + prQs(candParams), { signal });
        check();
        if (cr?.quota) quotaMsg = cr.message;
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
        const p = await prCall('/prices?' + prQs({ type: cand.id, year: yr, currency, set: fromSet ? 1 : '', mint: clues.mint_mark }), { signal });
        check();
        if (p?.quota) quotaMsg = p.message;
        if (!p || p.quota) return null;
        return { pr: p, v: valueFromGrades(p.prices, grade, p.face, p.currency, { set_issue: !!p.issue?.set, from_set: fromSet }), cand, yr };
      };
      const findExact = async (yr) => {
        if (!candParams) return null;
        const cr = await prCall('/candidates?' + prQs({ ...candParams, year: yr }), { signal });
        check();
        return cr?.exact && cr.candidates?.[0] ? cr.candidates[0] : null;
      };
      const sidePromise = Promise.all([
        compsQ ? prCall('/comps?' + prQs({ q: compsQ, kind: category, currency }), { signal }).catch(() => null) : Promise.resolve(null),
        marketQs ? prCall('/market?' + marketQs, { signal }).catch(() => null) : Promise.resolve(null),
      ]);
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
          const c = y === year ? chosen : await findExact(y);
          const r = !c ? null : (y === year && P ? P : await priceOf(c, y));
          results.push({ year: y, title: c?.title || null, mid: r?.v?.mid ?? null, currency: r?.pr?.currency || null, sets_only: !!r?.pr?.year_sets_only });
        }
        const same = results.length > 0 && results.every((x) => x.mid != null && x.mid === results[0].mid && x.currency === results[0].currency);
        yearCheck = { options: yearInfo.options, same, results, suspect: yearInfo.suspect || null };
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
      a.grade_prices = pr ? { currency: pr.currency, prices: pr.prices, grade, price_grade: P?.v?.price_grade || null, set_issue: !!pr.issue?.set } : null;
      a.comps = liveComps;
      a.comps_status = comps?.not_configured ? 'not_configured' : (liveComps ? 'ok' : 'none');
      a.clues = { country: clues.country || null, denomination: clues.denomination || null, year: clues.year || null, legend: clues.legend || null, metal: clues.metal || null, edge: clues.edge || null, mint_mark: clues.mint_mark || null,
        maker: clues.issuer_or_maker || null, watch_model: clues.model || null, reference: clues.reference || null, caliber: clues.caliber || null, era: clues.era || null, model: idr?.model || null };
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
