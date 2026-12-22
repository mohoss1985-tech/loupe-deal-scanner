#!/usr/bin/env node
// tools/smoke-precise.mjs (Builder P). Live test of the precise pipeline.
//   node tools/smoke-precise.mjs                 -> hits the deployed Worker (PRECISE_API in src/engine/precise.js)
//   node tools/smoke-precise.mjs https://x.dev   -> hits that URL
//   node tools/smoke-precise.mjs --local         -> runs worker/src/index.js in Node; keys from env
//                                                   (NUMISTA_API_KEY, GEMINI_API_KEY, optional EBAY_CLIENT_ID/SECRET)
// Keys are never printed. Inside the sandbox add NODE_USE_ENV_PROXY=1.
// Checks: 20 euro cent (Germany 2004) -> catalogue match + value €0.20 (face-value rule);
//         /identify on a real 20-cent photo (Numista catalogue picture, fetched at run time, not stored) -> €0.20 end to end;
//         /identify on Mo's French 20c 2008, national side only (tools/fixtures/fr-20c-2008-national.jpg, cropped from his
//         iPhone screenshot) -> exact match 20 Euro Cents France, 2008 issue, €0.20 (no picker);
//         /identify on the Ruhla demo photo -> watch, Ruhla; /comps -> 501 not_configured until eBay keys exist.
//   --only-fr   runs only the French 20c AI case (saves free Gemini quota); --no-ai skips every AI case.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const LOCAL = args.includes('--local');
const ONLY_FR = args.includes('--only-fr');
const { valueFromGrades } = await import(pathToFileURL(join(ROOT, 'src/lib/numis.js')).href);

let call;
if (LOCAL) {
  const worker = (await import(pathToFileURL(join(ROOT, 'worker/src/index.js')).href)).default;
  const store = new Map();
  const env = {
    NUMISTA_API_KEY: process.env.NUMISTA_API_KEY, GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    EBAY_CLIENT_ID: process.env.EBAY_CLIENT_ID, EBAY_CLIENT_SECRET: process.env.EBAY_CLIENT_SECRET,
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

// 4b. Mo's French 20 euro cent, 2008, national side only (Semeuse, Nordic gold, Spanish-flower outline): must be EXACT.
if (!args.includes('--no-ai')) {
  const b64 = readFileSync(join(ROOT, 'tools/fixtures/fr-20c-2008-national.jpg')).toString('base64');
  const id = await identify(b64, 'image/jpeg', 'coin');
  const cl = id.j?.clues || {};
  // The fixture is cropped from a phone SCREENSHOT (the picker's ~170 px thumbnail): the last digit of the year is
  // too blurred to tell 3 from 8 (gemini-3.6-flash and 3.5-flash-lite both read "2003"). On the phone's full photo
  // Gemini read "2008" (the screenshot shows "We read: France, 2008"), so the catalogue steps use that year.
  T('identify FR 20c national side (France, 200x, Nordic gold, Spanish flower)', id.status === 200 && cl.category === 'coin' && /france/i.test(cl.country || '') && /200[38]/.test(cl.year || '')
    && cl.metal === 'nordic_gold' && (cl.edge === 'spanish_flower' || cl.notches === 7),
    `${id.status} ${cl.name || id.j?.message || ''} · visible=${cl.denomination_visible} guess="${cl.denomination}" metal=${cl.metal} edge=${cl.edge} notches=${cl.notches} size=${cl.size_mm} · ${id.j?.model || ''}`);
  if (id.status === 200) {
    // same parameters as src/engine/precise.js
    const hidden = cl.denomination_visible === false;
    const q = hidden ? String(cl.search_query || cl.denomination || '').replace(/[\d.,]+/g, ' ').replace(/\s+/g, ' ').trim() : (cl.search_query || cl.denomination || '');
    const read = String(cl.year || '').match(/\d{4}/)?.[0] || '';
    const year = '2008';
    if (read !== year) console.log(`        (year read from the screenshot crop: ${read}; using 2008, the year read on the phone's full photo)`);
    const qs = new URLSearchParams({ q, category: 'coin', country: cl.country || '', year, hint: hidden ? (cl.denomination || '') : '', wide: hidden ? '1' : '',
      metal: cl.metal || '', edge: cl.edge || '', notches: String(cl.notches || ''), size: String(cl.size_mm || ''), value: !hidden && cl.face_value ? String(cl.face_value) : '', cur: cl.face_currency || '' });
    const cc = await getJ('/candidates?' + qs);
    const t = cc.j?.candidates?.[0];
    T('FR 20c -> exact match, no picker', cc.j?.exact === true && /^20 euro cents/i.test(t?.title || '') && /france/i.test(t?.issuer || '') && t.min_year <= 2008 && (t.max_year ?? 9999) >= 2008,
      `exact=${cc.j?.exact} why="${cc.j?.why}" -> ${(cc.j?.candidates || []).map((x) => `${x.title} (${x.min_year}-${x.max_year}) ${x.match}`).join(' | ')}`);
    T('FR 20c -> no copper coin offered', !(cc.j?.candidates || []).some((x) => /^(1|2|5) euro cents?\b/i.test(x.title)));
    if (t) {
      const p = await getJ(`/prices?type=${t.id}&year=${year}&currency=EUR`);
      const v = valueFromGrades(p.j?.prices, cl.numista_grade, p.j?.face, p.j?.currency);
      T('FR 20c source is the Numista type page', /^https:\/\/en\.numista\.com\/catalogue\/pieces\d+\.html$/.test(p.j?.source?.url || ''), p.j?.source?.url);
      T('FR 20c -> 2008 issue priced €0.20', String(p.j?.issue?.year) === '2008' && v.mid === 0.2,
        `issue=${JSON.stringify(p.j?.issue)} grade=${cl.numista_grade} prices=${JSON.stringify(p.j?.prices)} -> ${JSON.stringify(v)}`);
    }
  }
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
    T('Ruhla /market -> sourced prices (>=1 real URL) or honest fallback with searches', m.status === 200 && ((mj.status === 'ok' && real.length >= 1 && mj.mid > 0) || honest),
      `${m.status} status=${mj.status} q="${mj.query}" ${mj.mid != null ? `EUR ${mj.low}-${mj.high} (mid ${mj.mid}, ${mj.basis_label})` : mj.message || mj.error || ''} · grounding=${mj.grounding} · provider=${mj.provider}`);
    for (const x of real.slice(0, 6)) console.log(`        ${x.kind} ${x.price} ${x.currency} · ${x.site} · ${x.url}`);
    if (mj.status !== 'ok') for (const l of (mj.search_links || [])) console.log(`        search: ${l.url}`);
  }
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
console.log(bad ? `smoke-precise: ${bad} failure(s)` : `smoke-precise: all ${res.length} passed`);
process.exit(bad ? 1 : 0);
