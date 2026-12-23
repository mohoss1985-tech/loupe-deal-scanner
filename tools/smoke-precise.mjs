#!/usr/bin/env node
// tools/smoke-precise.mjs (Builder P). Live test of the precise pipeline.
//   node tools/smoke-precise.mjs                 -> hits the deployed Worker (PRECISE_API in src/engine/precise.js)
//   node tools/smoke-precise.mjs https://x.dev   -> hits that URL
//   node tools/smoke-precise.mjs --local         -> runs worker/src/index.js in Node; keys from env
//                                                   (NUMISTA_API_KEY, GEMINI_API_KEY, optional TAVILY_API_KEY, EBAY_CLIENT_ID/SECRET)
// Keys are never printed. Inside the sandbox add NODE_USE_ENV_PROXY=1.
// Checks: 20 euro cent (Germany 2004) -> catalogue match + value €0.20 (face-value rule);
//         /identify on a real 20-cent photo (Numista catalogue picture, fetched at run time, not stored) -> €0.20 end to end;
//         /identify on Mo's French 20c 2008, national side only (tools/fixtures/fr-20c-2008-national.jpg, cropped from his
//         iPhone screenshot) -> exact match 20 Euro Cents France, 2008 issue, €0.20 (no picker);
//         /identify on the Ruhla demo photo -> watch, Ruhla; /comps -> 501 not_configured until eBay keys exist.
//   --only-fr   runs only the French 20c AI case (saves free Gemini quota); --no-ai skips every AI case.
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const LOCAL = args.includes('--local');
const ONLY_FR = args.includes('--only-fr');
const { valueFromGrades, resolveYear, confusableYears } = await import(pathToFileURL(join(ROOT, 'src/lib/numis.js')).href);

let call;
if (LOCAL) {
  const worker = (await import(pathToFileURL(join(ROOT, 'worker/src/index.js')).href)).default;
  const kvFile = process.env.LOUPE_KV; // optional: keep answers in this file, so a second run spends no calls
  const store = new Map(kvFile && existsSync(kvFile) ? JSON.parse(readFileSync(kvFile)) : []);
  if (kvFile) process.on('exit', () => writeFileSync(kvFile, JSON.stringify([...store])));
  const env = {
    NUMISTA_API_KEY: process.env.NUMISTA_API_KEY, GEMINI_API_KEY: process.env.GEMINI_API_KEY, GEMINI_MODEL: process.env.GEMINI_MODEL,
    EBAY_CLIENT_ID: process.env.EBAY_CLIENT_ID, EBAY_CLIENT_SECRET: process.env.EBAY_CLIENT_SECRET, TAVILY_API_KEY: process.env.TAVILY_API_KEY,
    CACHE: { async get(k) { return store.has(k) ? JSON.parse(store.get(k)) : null; }, async put(k, v) { store.set(k, v); } },
  };
  call = (path, init) => worker.fetch(new Request('https://local.test' + path, init), env, { waitUntil() {} });
} else {
  const src = readFileSync(join(ROOT, 'src/engine/precise.js'), 'utf8');
  const base = args.find((a) => /^https?:/.test(a)) || src.match(/PRECISE_API = '([^']+)'/)?.[1];
  call = (path, init) => fetch(base + path, init);
  console.log('Worker:', base);
}

const res = [];
const T = (name, ok, info = '') => { res.push(ok); console.log(`${ok ? '  ok  ' : '  FAIL'} ${name}${info ? ' · ' + info : ''}`); };
const getJ = async (path, init) => { const r = await call(path, init); let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };

// 1. health
const h = await getJ('/health');
T('health', h.status === 200 && h.j?.ok, JSON.stringify(h.j));

// 2. candidates: 20 euro cent, Germany, 2004
const c = await getJ('/candidates?q=' + encodeURIComponent('20 euro cent') + '&category=coin&country=Germany&year=2004');
const top = c.j?.candidates?.[0];
T('candidates 20c Germany', c.status === 200 && /20 euro cent/i.test(top?.title || '') && /germany/i.test(top?.issuer || ''), top ? `${top.title} · ${top.issuer} · ${top.match} (${top.score})` : JSON.stringify(c.j));
T('candidate has images', !!(top?.obverse_thumbnail && top?.reverse_thumbnail));

// 3. prices -> €0.20
let picture = null, pictureBack = null;
if (top) {
  const p = await getJ(`/prices?type=${top.id}&year=2004&currency=EUR`);
  const v = valueFromGrades(p.j?.prices, 'vf', p.j?.face, p.j?.currency);
  picture = p.j?.type?.obverse_picture || null;
  pictureBack = p.j?.type?.reverse_picture || null;
  T('face rule applies', p.j?.face?.applies === true && p.j?.face?.value === 0.2 && p.j?.face?.currency === 'EUR', JSON.stringify(p.j?.face));
  T('20c at VF = €0.20', v.mid === 0.2 && v.basis === 'face_value', JSON.stringify({ issue: p.j?.issue, prices: p.j?.prices, value: v }));
  T('DE 20c source is the Numista type page', /^https:\/\/en\.numista\.com\/catalogue\/pieces\d+\.html$/.test(p.j?.source?.url || '') && p.j?.source?.url === p.j?.type?.url, p.j?.source?.url);
}

async function identify(b64, mime, kind) {
  return getJ('/identify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ images: [{ mime, data: b64 }], kind }) });
}

// 4. end to end on real 20-cent photos (Numista catalogue pictures, fetched at run time, not stored)
async function grab(u) {
  const img = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/*' } }); // Numista 403s requests without a UA
  if (!/^image\//.test(img.headers.get('content-type') || '')) { T('download photo', false, `${img.status} ${img.headers.get('content-type')}`); return null; }
  return Buffer.from(await img.arrayBuffer()).toString('base64');
}
async function identifyMany(list, kind) {
  return getJ('/identify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ images: list.map((d) => ({ mime: 'image/jpeg', data: d })), kind }) });
}
if (!args.includes('--no-ai') && !ONLY_FR && picture && pictureBack) {
  const front = await grab(picture), back = await grab(pictureBack);
  if (front && back) {
    // a) both sides: the value is printed on the common side -> exact match -> €0.20
    const id = await identifyMany([front, back], 'coin');
    const cl = id.j?.clues || {};
    T('identify 20c (both sides)', id.status === 200 && cl.category === 'coin' && /20/.test(cl.denomination || cl.search_query || ''),
      `${id.status} ${cl.name || id.j?.message || ''} · q="${cl.search_query}" visible=${cl.denomination_visible} country=${cl.country} year=${cl.year} grade=${cl.numista_grade} · ${id.j?.model || ''}`);
    if (id.status === 200) {
      const year = String(cl.year || '').match(/\d{4}/)?.[0] || '';
      const c2 = await getJ('/candidates?' + new URLSearchParams({ q: cl.search_query || cl.denomination || '', category: 'coin', country: cl.country || '', year }));
      const t2 = c2.j?.candidates?.[0];
      if (t2) {
        const p2 = await getJ(`/prices?type=${t2.id}&year=${year}&currency=EUR`);
        // graded at VF (a flea-market coin): the Numista catalogue picture is a mint coin, so the reader may say UNC (€0.50)
        const v2 = valueFromGrades(p2.j?.prices, 'vf', p2.j?.face, p2.j?.currency);
        T('end to end 20c -> €0.20 at VF', v2.mid === 0.2 && /^20 euro cents/i.test(t2.title), `${t2.title} · ${t2.issuer} -> ${JSON.stringify(v2)}`);
      } else T('end to end 20c -> €0.20', false, 'no candidate: ' + JSON.stringify(c2.j));
    }
    // b) national side only (Brandenburg Gate, same on 10/20/50 cent): the 20c must still be offered in the picker
    const id1 = await identifyMany([front], 'coin');
    const c1 = id1.j?.clues || {};
    if (id1.status === 200) {
      const hidden = c1.denomination_visible === false;
      const q = hidden ? String(c1.search_query || c1.denomination || '').replace(/[\d.,]+/g, ' ').replace(/\s+/g, ' ').trim() : (c1.search_query || c1.denomination || '');
      const year = String(c1.year || '').match(/\d{4}/)?.[0] || '';
      const cc = await getJ('/candidates?' + new URLSearchParams({ q, category: 'coin', country: c1.country || '', year, hint: hidden ? (c1.denomination || '') : '', wide: hidden ? '1' : '' }));
      const has20 = (cc.j?.candidates || []).some((x) => /^20 euro cent/i.test(x.title) && /germany/i.test(x.issuer));
      T('national side only -> 20c offered in the picker', has20, `visible=${c1.denomination_visible} guess="${c1.denomination}" -> ${(cc.j?.candidates || []).map((x) => x.title).join(' | ')}`);
    } else T('identify 20c (national side only)', false, `${id1.status} ${id1.j?.message || ''}`);
  }
}

// 4b. Mo's French 20 euro cent, 2008, national side only (Semeuse, Nordic gold, Spanish-flower outline).
// v2.5: same flow as src/engine/precise.js: frame read -> coin re-read ('read') -> date zoom ('date', cropped with
// macOS sips from the date_box) -> resolveYear. Must give 2008 (sure) or "2008 or 2003?" (unsure, confirm chips),
// NEVER a confident 2003; price €0.20 either way (worn everyday coin = face value, never the 2003 BU-set price).
if (!args.includes('--no-ai')) {
  const fixture = join(ROOT, 'tools/fixtures/fr-20c-2008-national.jpg');
  const b64 = readFileSync(fixture).toString('base64');
  const id = await identify(b64, 'image/jpeg', 'coin');
  const cl = id.j?.clues || {};
  T('identify FR 20c national side (France, Nordic gold, Spanish flower)', id.status === 200 && cl.category === 'coin' && /france/i.test(cl.country || '')
    && cl.metal === 'nordic_gold' && (cl.edge === 'spanish_flower' || cl.notches === 7),
    `${id.status} ${cl.name || id.j?.message || ''} · year=${cl.year} (${cl.year_confidence}) alts=${JSON.stringify(cl.year_alternatives || [])} metal=${cl.metal} edge=${cl.edge} notches=${cl.notches} · ${id.j?.model || ''}${id.j?.cached ? ' (cached)' : ''}`);
  if (id.status === 200) {
    const reads = [cl];
    // pass 2: the fixture is already the coin crop, so the 'read' pass gets the same image
    const r2 = await getJ('/identify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'read', images: [{ mime: 'image/jpeg', data: b64 }] }) });
    const rd = r2.j?.read || null;
    T('read pass answers', r2.status === 200 && rd && 'year' in rd, `${r2.status} year=${rd?.year} (${rd?.year_confidence}) alts=${JSON.stringify(rd?.year_alternatives || [])} date_box=${JSON.stringify(rd?.date_box)} · ${r2.j?.model || r2.j?.message || ''}`);
    if (rd) reads.push(rd);
    if (rd && Array.isArray(rd.date_box) && rd.date_box.length === 4) {
      try {
        const tmp = mkdtempSync(join(tmpdir(), 'loupe-'));
        const [y0, x0, y1, x1] = rd.date_box.map((v) => Math.max(0, Math.min(1000, +v)) / 1000);
        const W = 800, H = 800, pad = 0.6;
        const h = Math.round((y1 - y0) * H * (1 + 2 * pad)), w = Math.round((x1 - x0) * W * (1 + 2 * pad));
        const cy = Math.round(((y0 + y1) / 2) * H - H / 2), cx = Math.round(((x0 + x1) / 2) * W - W / 2);
        const out = join(tmp, 'date.jpg');
        execFileSync('sips', ['-c', String(Math.max(16, h)), String(Math.max(16, w)), '--cropOffset', String(Math.max(0, cy + H / 2 - h / 2)), String(Math.max(0, cx + W / 2 - w / 2)), fixture, '--out', out], { stdio: 'ignore' });
        execFileSync('sips', ['-Z', '900', out], { stdio: 'ignore' });
        const d64 = readFileSync(out).toString('base64');
        const r3 = await getJ('/identify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'date', images: [{ mime: 'image/jpeg', data: d64 }] }) });
        const rz = r3.j?.read || null;
        console.log(`        date zoom: ${r3.status} year=${rz?.year} (${rz?.year_confidence}) alts=${JSON.stringify(rz?.year_alternatives || [])} · ${r3.j?.model || r3.j?.message || ''}`);
        if (rz) reads.push(rz);
      } catch (e) { console.log('        (date zoom skipped: ' + e.message + ')'); }
    }
    let yi = resolveYear(reads);
    // same safety net as the app: a "sure" year that was only struck for BU/Proof sets, on a worn coin, is re-asked
    if (yi.sure && ['g', 'vg', 'f', 'vf', 'xf'].includes(cl.numista_grade || 'vf')) {
      const c0 = await getJ('/candidates?' + new URLSearchParams({ q: '20 euro cent', category: 'coin', country: cl.country || '', year: yi.year, value: '0.2', cur: 'EUR' }));
      const t0 = c0.j?.candidates?.[0];
      const p0 = t0 ? await getJ(`/prices?type=${t0.id}&year=${yi.year}&currency=EUR`) : null;
      if (p0?.j?.year_sets_only) { yi = { ...yi, sure: false, options: [...new Set([yi.year, ...confusableYears(yi.year)])] }; console.log(`        ${yi.year} exists only in sets -> unsure, ask: ${yi.options.join(' or ')}`); }
    }
    T('FR 20c year: 2008, or unsure 2008/2003 (never a confident 2003)', (yi.sure && yi.year === '2008') || (!yi.sure && yi.options.includes('2008')),
      `sure=${yi.sure} year=${yi.year} options=${JSON.stringify(yi.options)} conf=${yi.confidence}`);
    T('FR 20c never a confident 2003', !(yi.sure && yi.year === '2003'));
    // catalogue + price for every year still possible (the app asks the user first; here: all must give €0.20)
    const hidden = cl.denomination_visible === false;
    const q = hidden ? String(cl.search_query || cl.denomination || '').replace(/[\d.,]+/g, ' ').replace(/\s+/g, ' ').trim() : (cl.search_query || cl.denomination || '');
    const years = yi.sure ? [yi.year] : yi.options.slice(0, 3);
    const vals = [];
    for (const year of years) {
      const qs = new URLSearchParams({ q, category: 'coin', country: cl.country || '', year, hint: hidden ? (cl.denomination || '') : '', wide: hidden ? '1' : '',
        metal: cl.metal || '', edge: cl.edge || '', notches: String(cl.notches || ''), size: String(cl.size_mm || ''), value: !hidden && cl.face_value ? String(cl.face_value) : '', cur: cl.face_currency || '' });
      const cc = await getJ('/candidates?' + qs);
      const t = cc.j?.candidates?.[0];
      T(`FR 20c ${year} -> exact 20c France`, cc.j?.exact === true && /^20 euro cents/i.test(t?.title || '') && /france/i.test(t?.issuer || ''),
        `exact=${cc.j?.exact} -> ${(cc.j?.candidates || []).map((x) => `${x.title} (${x.min_year}-${x.max_year})`).join(' | ')}`);
      T(`FR 20c ${year} -> no copper coin offered`, !(cc.j?.candidates || []).some((x) => /^(1|2|5) euro cents?\b/i.test(x.title)));
      if (!t) continue;
      // asked in USD on purpose: the Worker must still price a euro coin in EUR (face rule) and add an explicit rate
      const p = await getJ(`/prices?type=${t.id}&year=${year}&currency=USD`);
      const v = valueFromGrades(p.j?.prices, cl.numista_grade, p.j?.face, p.j?.currency, { set_issue: !!p.j?.issue?.set });
      vals.push(v.mid);
      T(`FR 20c ${year} -> €0.20 in EUR (asked USD, fx noted)`, p.j?.currency === 'EUR' && v.mid === 0.2 && v.basis === 'face_value' && p.j?.fx?.to === 'USD' && p.j?.fx?.rate > 0,
        `${t.title} issue=${JSON.stringify(p.j?.issue)} sets_only=${p.j?.year_sets_only} grade=${cl.numista_grade} cur=${p.j?.currency} fx=${JSON.stringify(p.j?.fx)} prices=${JSON.stringify(p.j?.prices)} -> ${v.mid} ${v.basis}`);
    }
    T('FR 20c price identical for every possible year', vals.length > 0 && vals.every((x) => x === 0.2), JSON.stringify({ years, vals }));
  }
}
// 4c. regression of Mo's screen: type 101 (1st map), 2003 = BU set only -> a worn coin is face value, not $2.28
{
  const p = await getJ('/prices?type=101&year=2003&currency=USD');
  const v = valueFromGrades(p.j?.prices, 'xf', p.j?.face, p.j?.currency, { set_issue: !!p.j?.issue?.set });
  T('1st map 2003 (BU set only) worn -> €0.20, set issue flagged', p.j?.currency === 'EUR' && p.j?.year_sets_only === true && p.j?.issue?.set === true && v.mid === 0.2,
    `issue=${JSON.stringify(p.j?.issue)} cur=${p.j?.currency} prices=${JSON.stringify(p.j?.prices)} -> ${v.mid} ${v.basis}`);
}

// 5. Ruhla demo photo
if (!args.includes('--no-ai') && !ONLY_FR) {
  const b64 = readFileSync(join(ROOT, 'src/assets/demo/ruhla.webp')).toString('base64');
  const id = await identify(b64, 'image/webp', 'watch');
  const cl = id.j?.clues || {};
  T('identify Ruhla', id.status === 200 && cl.category === 'watch' && /ruhla/i.test(`${cl.issuer_or_maker} ${cl.name}`),
    `${id.status} ${cl.name || id.j?.message || ''} · maker=${cl.issuer_or_maker} model=${cl.model} ref=${cl.reference} checks=${(cl.checks || []).length}`);
  // 5b. v2.4 /market: real web prices with their source URLs, or the honest fallback with search links
  if (id.status === 200) {
    const mq = new URLSearchParams({ kind: 'watch', brand: cl.issuer_or_maker || 'Ruhla', model: cl.model || '', ref: cl.reference || '', caliber: cl.caliber || '', era: cl.era || '', condition: cl.condition_grade || '', name: cl.name || '' });
    const m = await getJ('/market?' + mq);
    const mj = m.j || {};
    const real = (mj.sources || []).filter((x) => /^https:\/\//.test(x.url || ''));
    const honest = mj.status === 'none' && (mj.search_links || []).some((l) => /chrono24\.com\/search/.test(l.url)) && (mj.search_links || []).some((l) => /LH_Sold=1/.test(l.url));
    T('Ruhla /market -> sourced prices (>=1 real URL) or honest fallback with searches', m.status === 200 && ((mj.status === 'ok' && real.length >= 5 && mj.mid > 0) || (mj.status === 'few' && real.length >= 1 && mj.mid == null) || honest),
      `${m.status} status=${mj.status} q="${mj.query}" ${mj.mid != null ? `EUR ${mj.low}-${mj.high} (mid ${mj.mid}, ${mj.basis_label})` : mj.message || mj.error || ''} · left out ${mj.rejected} · provider=${mj.provider}`);
    for (const x of real.slice(0, 6)) console.log(`        ${x.kind} ${x.price} ${x.currency} · ${x.site} · ${x.url}`);
    if (mj.status !== 'ok') for (const l of (mj.search_links || [])) console.log(`        search: ${l.url}`);
  }
}

// 5c. v2.6 silver coins: metal value with its source, and the mint letter picks the issue
{
  const p = (await getJ('/prices?type=679&year=1960&currency=EUR')).j;
  T('5 Francs 1960: silver value with source and day', p?.melt?.fine_grams === 10.02 && p.melt.value > 0 && /gold-api/.test(p.melt.source?.url || '') && !!p.melt.spot?.at, JSON.stringify(p?.melt));
  const d = (await getJ('/prices?type=1933&year=1951&mint=J&currency=EUR')).j;
  T('5 DM 1951 with mint letter J -> the J issue', d?.issue?.mint_letter === 'J' && d.mint_status === 'read', JSON.stringify(d?.issue));
}
// 5d. v2.6 watches seen going wrong on 2026-12-22 (needs the search key; costs 4 search credits when not cached)
if (!args.includes('--no-search')) for (const [name, qs, bad] of [
  ['Seiko 5 cal. 7009', { brand: 'Seiko', model: 'Seiko 5 Automatic', caliber: '7009', era: '1980s' }, /SNK|7S26/i],
  ['Omega Seamaster 165.002', { brand: 'Omega', model: 'Seamaster', ref: '165.002', caliber: '552', era: '1960s' }, /companion|300 military/i],
]) {
  const m = (await getJ('/market?kind=watch&' + new URLSearchParams(qs))).j || {};
  const used = (m.sources || []).filter((x) => x.used);
  const min = m.basis === 'sold' ? 3 : 5;
  T(`${name}: only this watch, or no range`, m.status === 'ok' ? m.n >= min && !used.some((x) => bad.test(x.title + x.url)) && (m.basis !== 'sold' || used.every((x) => /^20\d\d-\d\d/.test(x.date))) : m.mid == null,
    `status=${m.status} ${m.basis} n=${m.n} EUR ${m.low}/${m.mid}/${m.high} left out ${m.rejected}`);
}

// 6. comps
const cp = await getJ('/comps?q=' + encodeURIComponent('Ruhla chronograph') + '&kind=watch&currency=EUR');
if (cp.status === 501) T('comps not_configured (501) until eBay keys exist', cp.j?.error === 'not_configured');
else T('comps live', cp.status === 200 && cp.j?.basis === 'asking', `n=${cp.j?.n} median=${cp.j?.median} ${cp.j?.currency}`);

// 7. CORS
const o1 = await call('/health', { headers: { Origin: 'https://mohoss1985-tech.github.io' } });
const o2 = await call('/health', { headers: { Origin: 'https://evil.example' } });
T('CORS allows the Pages origin', o1.headers.get('access-control-allow-origin') === 'https://mohoss1985-tech.github.io');
T('CORS refuses other origins', o2.status === 403 && !o2.headers.get('access-control-allow-origin'));

const bad = res.filter((x) => !x).length;
const use = (await getJ('/health')).j?.month;
if (use) console.log('Used this month: ' + JSON.stringify(use));
console.log(bad ? `smoke-precise: ${bad} failure(s)` : `smoke-precise: all ${res.length} passed`);
process.exit(bad ? 1 : 0);
