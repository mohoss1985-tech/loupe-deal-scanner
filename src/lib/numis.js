// lib/numis.js (Builder P). Pure helpers shared by the client bundle, the Cloudflare Worker (worker/src/index.js
// imports this file) and tools/check.mjs. No DOM, no fetch, no imports.
// Numista grade scale (verified live 2026-12-21 on /v3/types/{id}/issues/{issue}/prices): g vg f vf xf au unc.

export const NUMISTA_GRADES = ['g', 'vg', 'f', 'vf', 'xf', 'au', 'unc'];
/** Grades of a coin that has been in circulation (wear on the high points). */
export const CIRCULATED_GRADES = ['g', 'vg', 'f', 'vf', 'xf'];
export const NUMISTA_GRADE_LABEL = {
  g: 'Good (G)', vg: 'Very Good (VG)', f: 'Fine (F)', vf: 'Very Fine (VF)',
  xf: 'Extremely Fine (XF)', au: 'About Uncirculated (AU)', unc: 'Uncirculated (UNC)',
};

/** Free text grade ("VF-20", "Extremely fine", "MS63", "BU", "worn") + optional condition % -> Numista grade code or null. */
export function gradeFromText(text, pct = null) {
  const t = String(text ?? '').toLowerCase().replace(/[_]/g, ' ').trim();
  if (t) {
    const sheldon = t.match(/\b(?:ms|pr|pf|au|xf|ef|vf|f|vg|g|ag|fr|p)\s*-?\s*(\d{1,2})\b/);
    if (sheldon) {
      const n = +sheldon[1];
      if (n >= 60) return 'unc';
      if (n >= 50) return 'au';
      if (n >= 40) return 'xf';
      if (n >= 20) return 'vf';
      if (n >= 12) return 'f';
      if (n >= 8) return 'vg';
      return 'g';
    }
    const rules = [
      [/\b(about|almost|nearly) unc|\bau\b|\baunc\b/, 'au'],
      [/\bunc(irculated)?\b|\bbu\b|brilliant unc|mint state|\bms\b|proof|\bfdc\b|\bstgl\b|\bneuf\b/, 'unc'],
      [/extremely fine|extra fine|\bxf\b|\bef\b|\bvz\b|\bsup\b/, 'xf'],
      [/very fine|\bvf\b|\btb\b/, 'vf'],
      [/very good|\bvg\b/, 'vg'],
      [/\bfine\b|\bf\b/, 'f'],
      [/about good|\bag\b|\bgood\b|\bg\b|\bfair\b|\bpoor\b|\bworn\b|heavy wear/, 'g'],
    ];
    for (const [re, g] of rules) if (re.test(t)) return g;
  }
  const p = pct == null || pct === '' ? NaN : Number(pct);
  if (Number.isFinite(p)) {
    if (p >= 95) return 'unc';
    if (p >= 85) return 'au';
    if (p >= 72) return 'xf';
    if (p >= 55) return 'vf';
    if (p >= 40) return 'f';
    if (p >= 25) return 'vg';
    return 'g';
  }
  return null;
}

/** Numista currency name -> ISO 4217 (only the ones the face-value rule needs). */
export function currencyIso(name) {
  const n = String(name ?? '').toLowerCase();
  if (/^euro\b/.test(n)) return 'EUR';
  if (/united states dollar|^us dollar|^dollar \(us|^dollar$/.test(n)) return 'USD';
  if (/pound sterling|^pound \(uk|^pound$/.test(n)) return 'GBP';
  if (/swiss franc|^franc \(switz/.test(n)) return 'CHF';
  return null;
}

/** True for an everyday circulation coin/note type that is still legal tender (not commemorative, not collector). */
export function isEverydayCirculation(type) {
  const ot = String(type?.object_type?.name ?? type?.type ?? '').toLowerCase();
  if (!/^standard circulation/.test(ot)) return false;
  if (type?.demonetization?.is_demonetized) return false;
  const v = Number(type?.value?.numeric_value);
  return Number.isFinite(v) && v > 0;
}

/** Numista type -> {applies, value, currency, text}. "applies" = the face-value rule is in force for this type. */
export function faceValueInfo(type) {
  const value = Number(type?.value?.numeric_value);
  const curName = type?.value?.currency?.name || type?.value?.currency?.full_name || '';
  const currency = currencyIso(curName);
  const text = type?.value?.text || null;
  const applies = isEverydayCirculation(type) && currency != null;
  return { applies, value: Number.isFinite(value) ? value : null, currency, text };
}

/** Index of a grade in the scale, or -1. */
function nmGradeIdx(g) { return NUMISTA_GRADES.indexOf(g); }

/** Price at a grade, else the nearest graded price (lower grade first, then higher). */
function nmPriceNear(map, g) {
  const i = nmGradeIdx(g);
  if (i < 0) return null;
  for (let d = 0; d < NUMISTA_GRADES.length; d++) {
    const lo = NUMISTA_GRADES[i - d], hi = NUMISTA_GRADES[i + d];
    if (lo && map[lo] != null) return map[lo];
    if (hi && map[hi] != null) return map[hi];
  }
  return null;
}

/** Nearest price within an allowed set of grades only. -> {price, grade} | null */
function nmNearIn(map, g, allowed) {
  const i = nmGradeIdx(g);
  if (i < 0) return null;
  for (let d = 0; d < NUMISTA_GRADES.length; d++) {
    for (const gg of [NUMISTA_GRADES[i - d], NUMISTA_GRADES[i + d]]) {
      if (gg && allowed.includes(gg) && map[gg] != null) return { price: map[gg], grade: gg };
    }
  }
  return null;
}

/** Numista says a circulated everyday coin is a scarce date only when F/VF prices are at least this many times face. */
export const SCARCE_FACTOR = 3;

/**
 * Value from Numista grade prices + the face-value rule.
 * prices: [{grade, price}] in `currency`; grade: Numista code or null (null -> 'vf', the usual flea-market grade);
 * face: faceValueInfo(type). opts: {set_issue: the priced issue is a BU/Proof set issue, from_set: the user says the piece
 * comes from a set or is uncirculated}.
 * v2.5 rule: an everyday circulation coin in a CIRCULATED grade (G..XF) is worth its face value, whatever the type or map,
 * unless Numista's circulated (F/VF) prices are clearly above face (>= 3x: a scarce date). Prices of higher grades
 * (AU/UNC) and of BU/Proof set issues are never used for a circulated coin. Face value is only compared in the same
 * currency as the prices (the Worker fetches prices in the coin's own currency).
 * -> {low, mid, high, grade, price_grade, basis:'numista'|'face_value'|null, face_only, scarce}
 */
export function valueFromGrades(prices, grade, face = null, currency = null, opts = {}) {
  const map = {};
  for (const p of Array.isArray(prices) ? prices : []) {
    const v = Number(p?.price);
    if (NUMISTA_GRADES.includes(p?.grade) && Number.isFinite(v)) map[p.grade] = v;
  }
  const g = NUMISTA_GRADES.includes(grade) ? grade : 'vf';
  const i = nmGradeIdx(g);
  const r2 = (x) => Math.round(x * 100) / 100;
  const faceOk = face?.applies && face.value != null && (!currency || !face.currency || face.currency === currency);
  const circulated = CIRCULATED_GRADES.includes(g) && !opts.from_set;
  if (faceOk && circulated) {
    const fv = face.value;
    const usable = opts.set_issue ? [] : CIRCULATED_GRADES; // set prices never price a circulated coin
    const near = nmNearIn(map, g, usable);
    const fvf = ['f', 'vf'].map((k) => (usable.includes(k) ? map[k] : null)).filter((x) => x != null);
    const scarce = !!near && near.price >= SCARCE_FACTOR * fv && (!fvf.length || Math.min(...fvf) >= SCARCE_FACTOR * fv);
    if (!scarce) return { low: r2(fv), mid: r2(fv), high: r2(fv), grade: g, price_grade: null, basis: 'face_value', face_only: true, scarce: false };
    const lo = i > 0 ? nmNearIn(map, NUMISTA_GRADES[i - 1], usable) : near;
    const hi = nmNearIn(map, NUMISTA_GRADES[Math.min(i + 1, 4)], usable);
    let mid = Math.max(near.price, fv), low = Math.max(lo?.price ?? mid, fv), high = Math.max(hi?.price ?? mid, fv);
    if (low > mid) low = mid;
    if (high < mid) high = mid;
    return { low: r2(low), mid: r2(mid), high: r2(high), grade: g, price_grade: near.grade, basis: 'numista', face_only: false, scarce: true };
  }
  const allowed = opts.set_issue && !opts.from_set && CIRCULATED_GRADES.includes(g) ? [] : NUMISTA_GRADES;
  const near = nmNearIn(map, g, allowed);
  let mid = near?.price ?? null;
  let low = i > 0 ? (nmNearIn(map, NUMISTA_GRADES[i - 1], allowed)?.price ?? mid) : mid;
  let high = i < NUMISTA_GRADES.length - 1 ? (nmNearIn(map, NUMISTA_GRADES[i + 1], allowed)?.price ?? mid) : mid;
  if (mid == null && !faceOk) return { low: null, mid: null, high: null, grade: g, price_grade: null, basis: null, face_only: false, scarce: false };
  let basis = 'numista';
  if (faceOk) {
    const fv = face.value;
    if (mid == null || mid <= fv) basis = 'face_value';
    mid = Math.max(mid ?? fv, fv);
    low = Math.max(low ?? fv, fv);
    high = Math.max(high ?? fv, fv);
  }
  if (low > mid) low = mid;
  if (high < mid) high = mid;
  return { low: r2(low), mid: r2(mid), high: r2(high), grade: g, price_grade: basis === 'numista' ? near?.grade ?? null : null, basis, face_only: basis === 'face_value' && low === high, scarce: false };
}

function nmTokens(s) {
  // v2.7: a fraction is one word, so "½ Cent (1⁄200 Dollar)" no longer looks like "1 Dollar"
  return String(s ?? '').toLowerCase().replace(/½/g, '1/2').replace(/¼/g, '1/4').replace(/¾/g, '3/4').replace(/(\d+)\s*[\/⁄]\s*(\d+)/g, ' $1of$2 ').replace(/euros?\b/g, 'euro').replace(/cents?\b/g, 'cent')
    .split(/[^a-z0-9À-ɏ]+/).filter((w) => w && w.length > 0);
}

/**
 * Rank a Numista search hit against the photo clues. -> score 0..1
 * clues: {q, country, year} (year: number or string with 4 digits)
 */
export function candidateScore(t, clues = {}) {
  const qt = nmTokens(clues.q);
  const tt = new Set(nmTokens(t?.title));
  let s = 0;
  if (qt.length) s += 0.45 * (qt.filter((w) => tt.has(w)).length / qt.length);
  else s += 0.2;
  const country = String(clues.country ?? '').toLowerCase().trim();
  const issuer = String(t?.issuer?.name ?? '').toLowerCase();
  if (country) { if (issuer === country || issuer.startsWith(country + ',') || issuer.includes(country)) s += 0.3; }
  else s += 0.1;
  const y = parseInt(String(clues.year ?? '').match(/\d{4}/)?.[0] || '', 10);
  if (Number.isFinite(y) && t?.min_year != null) {
    const max = t.max_year ?? t.min_year;
    if (y >= t.min_year && y <= max) s += 0.2;
  } else s += 0.08;
  if (/^standard circulation/i.test(t?.object_type?.name || '')) s += 0.05;
  return Math.max(0, Math.min(1, Math.round(s * 100) / 100));
}

/**
 * Euro coin physical specs (ECB / Wikipedia "Euro coins" spec table, checked 2026-12-22). value in euro.
 * 1c and 5c have a smooth edge, only the 2c has a groove; 10c and 50c have fine scallops; the 20c alone has the
 * "Spanish flower" outline with 7 indents; €1 = silver ring + gold centre, €2 = gold ring + silver centre.
 */
export const EURO_COIN_SPECS = [
  { value: 0.01, metal: 'copper', edge: 'smooth', mm: 16.25 },
  { value: 0.02, metal: 'copper', edge: 'groove', mm: 18.75 },
  { value: 0.05, metal: 'copper', edge: 'smooth', mm: 21.25 },
  { value: 0.1, metal: 'nordic_gold', edge: 'fine_scallops', mm: 19.75 },
  { value: 0.2, metal: 'nordic_gold', edge: 'spanish_flower', mm: 22.25 },
  { value: 0.5, metal: 'nordic_gold', edge: 'fine_scallops', mm: 24.25 },
  { value: 1, metal: 'bimetal_gold_centre', edge: 'milled', mm: 23.25 },
  { value: 2, metal: 'bimetal_silver_centre', edge: 'milled', mm: 25.75 },
];
const EURO_METAL_SETS = {
  copper: [0.01, 0.02, 0.05], nordic_gold: [0.1, 0.2, 0.5],
  bimetal_gold_centre: [1], bimetal_silver_centre: [2], bimetal: [1, 2],
};
// Only distinctive outlines narrow the set: a plain round outline is not evidence (scallops are easy to miss).
const EURO_EDGE_SETS = { spanish_flower: [0.2], fine_scallops: [0.1, 0.5], groove: [0.02], milled: [1, 2] };
const EURO_LABEL = { copper: 'copper colour', nordic_gold: 'Nordic gold colour', bimetal_gold_centre: 'two-tone, gold centre', bimetal_silver_centre: 'two-tone, silver centre', bimetal: 'two-tone',
  spanish_flower: 'Spanish-flower outline (7 notches)', fine_scallops: 'finely scalloped edge', groove: 'grooved edge', milled: 'milled edge' };

/** "20 Euro Cents (2nd map)" -> 0.2, "2 Euro" -> 2, "1 Euro Cent" -> 0.01, other titles -> null. */
export function euroValueFromTitle(title) {
  const t = String(title ?? '').toLowerCase();
  let m = t.match(/^(\d+)\s+euro\s+cents?\b/);
  if (m) return +m[1] / 100;
  m = t.match(/^(\d+)\s+euros?\b/);
  return m ? +m[1] : null;
}

/** 0.2 -> "20 euro cent", 2 -> "2 euro" (the catalogue search string). */
export function euroValueQuery(v) {
  return v < 1 ? `${Math.round(v * 100)} euro cent` : `${v} euro`;
}

/**
 * Which euro face values fit the physical clues read from the photo?
 * clues: {metal, edge, notches, size_mm}. -> {values:[...]|null, why:string}  (null = no usable clue or they conflict)
 */
export function euroValuesFromPhysical(clues = {}) {
  let metal = String(clues.metal ?? '').toLowerCase();
  let edge = String(clues.edge ?? '').toLowerCase();
  if (edge !== 'spanish_flower' && Number(clues.notches) === 7) edge = 'spanish_flower';
  const sets = [], why = [];
  if (EURO_METAL_SETS[metal]) { sets.push(EURO_METAL_SETS[metal]); why.push(EURO_LABEL[metal]); }
  if (EURO_EDGE_SETS[edge]) { sets.push(EURO_EDGE_SETS[edge]); why.push(EURO_LABEL[edge]); }
  if (!sets.length) return { values: null, why: '' };
  let values = sets.reduce((acc, s) => acc.filter((v) => s.includes(v)));
  if (!values.length) {
    // Conflicting clues: the outline is the more distinctive one (a 20c's notches can't be misread as copper).
    if (EURO_EDGE_SETS[edge] && edge !== 'milled') { values = EURO_EDGE_SETS[edge]; why.splice(0, why.length, EURO_LABEL[edge]); }
    else return { values: null, why: '' };
  }
  const mm = Number(clues.size_mm);
  if (values.length > 1 && Number.isFinite(mm) && mm > 10) {
    const near = EURO_COIN_SPECS.filter((s) => values.includes(s.value)).sort((a, b) => Math.abs(a.mm - mm) - Math.abs(b.mm - mm));
    if (near.length > 1 && Math.abs(near[0].mm - mm) <= 1 && Math.abs(near[1].mm - mm) > 1.5) { values = [near[0].value]; why.push(`about ${Math.round(mm)} mm`); }
  }
  return { values, why: why.join(' + ') };
}

/**
 * Filter and re-rank catalogue hits with every clue, and decide if one of them is the exact match.
 * types: Numista /types hits (raw or slim); clues: {q, country, year, values:[euro face values]|null, value_known, hidden,
 *   issuer_matched (the search was already restricted to the issuer, so the country fits)}
 * -> {list:[{type, score, conflicts:[], fits}], exact:boolean}
 *  - a euro type whose face value is not in clues.values is dropped (never a copper coin for a gold one);
 *  - a hit that conflicts with the country or year stays but is ranked "Weak";
 *  - exact = the value is known, country and year were read, and exactly one standard-circulation hit fits them all.
 */
export function rankCandidates(types, clues = {}) {
  const allowed = Array.isArray(clues.values) && clues.values.length ? clues.values : null;
  const country = String(clues.country ?? '').toLowerCase().trim();
  const y = parseInt(String(clues.year ?? '').match(/\d{4}/)?.[0] || '', 10);
  const issuerOf = (t) => String(t?.issuer?.name ?? t?.issuer ?? '').toLowerCase();
  const otOf = (t) => String(t?.object_type?.name ?? t?.object_type ?? '');
  const valueKnown = !!clues.value_known || (allowed?.length === 1);
  const qt = nmTokens(clues.q);
  const list = [];
  for (const t of types || []) {
    const ev = euroValueFromTitle(t?.title);
    if (allowed && ev != null && !allowed.some((v) => Math.abs(v - ev) < 1e-9)) continue;
    const conflicts = [];
    if (country && !clues.issuer_matched && !issuerOf(t).includes(country)) conflicts.push('country');
    if (Number.isFinite(y) && t?.min_year != null && (y < t.min_year || y > (t.max_year ?? t.min_year))) conflicts.push('year');
    let score = candidateScore({ ...t, issuer: { name: issuerOf(t) }, object_type: { name: otOf(t) } }, clues);
    if (conflicts.length) score = Math.min(score, 0.4);
    else if (clues.hidden && !valueKnown) score = Math.min(score, 0.6); // value not printed nor deduced: never "Strong"
    const tt = new Set(nmTokens(t?.title));
    const qAll = qt.every((w) => tt.has(w)); // the read denomination is in the title
    const fits = !conflicts.length && (!allowed || ev != null) && (!clues.value_known || qAll);
    list.push({ type: t, score, conflicts, fits, standard: /^standard circulation/i.test(otOf(t)) });
  }
  list.sort((a, b) => (b.fits - a.fits) || (b.standard - a.standard) || (b.score - a.score));
  let fit = list.filter((c) => c.fits);
  if (fit.length > 1 && fit.some((c) => c.standard)) fit = fit.filter((c) => c.standard);
  const exact = valueKnown && !!country && Number.isFinite(y) && fit.length === 1;
  if (exact) { fit[0].score = Math.max(fit[0].score, 0.95); fit[0].exact = true; list.splice(list.indexOf(fit[0]), 1); list.unshift(fit[0]); }
  return { list, exact };
}

/** Score -> the word shown beside the 5 dots in "Which one is it?". */
export function matchWord(score) {
  if (score >= 0.85) return 'Strong match';
  if (score >= 0.65) return 'Likely';
  if (score >= 0.45) return 'Possible';
  return 'Weak';
}

/** Asking-price stats for live listings: drops outliers (<30 % or >300 % of the median). -> {n, low, median, high} */
export function compStats(values) {
  const v = (Array.isArray(values) ? values : []).map(Number).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  const q = (arr, p) => {
    if (!arr.length) return null;
    const i = (arr.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return Math.round((arr[lo] + (arr[hi] - arr[lo]) * (i - lo)) * 100) / 100;
  };
  const m0 = q(v, 0.5);
  const kept = m0 == null ? [] : v.filter((x) => x >= 0.3 * m0 && x <= 3 * m0);
  return { n: kept.length, low: q(kept, 0.25), median: q(kept, 0.5), high: q(kept, 0.75) };
}

// ---- v2.5: year reading you can trust, set-only issues, face value for circulated grades ----

/** Digit pairs a worn or small date gets wrong most often. */
export const YEAR_CONFUSABLE = { 0: '9', 1: '7', 3: '8', 6: '9', 7: '1', 8: '3', 9: '6' };

/** "2008" -> other years one confusable digit away (["2003"]): used when the reader gives no alternatives. */
export function confusableYears(year, maxYear = new Date().getFullYear() + 1) {
  const y = String(year ?? '').match(/\d{4}/)?.[0];
  if (!y) return [];
  const out = [];
  for (let i = 2; i < 4; i++) { // the last two digits are the small, worn ones
    const alt = YEAR_CONFUSABLE[y[i]];
    const cand = alt ? y.slice(0, i) + alt + y.slice(i + 1) : null;
    if (cand && +cand <= maxYear) out.push(cand);
  }
  return out;
}

function nmYear(v, maxYear) {
  const y = String(v ?? '').match(/\b(1[5-9]\d\d|20\d\d)\b/)?.[1];
  return y && +y <= maxYear ? y : null;
}

/**
 * Decide the year from one or more reads of the same photo (full frame, then zoomed crops).
 * reads: [{year, year_confidence (0-1), year_alternatives: []}], in order of zoom (later = closer look).
 * -> {year, sure, confidence, options:[...], source:'read'|'none', disagree:boolean}
 *  sure = the closest read is >= 0.9 confident, NO read lists another possible year, and no other read >= 0.9 says another year.
 *  When not sure, `year` is the best guess and `options` lists every candidate (best first): the UI must ask.
 */
export function resolveYear(reads, { threshold = 0.9, maxYear = new Date().getFullYear() + 1 } = {}) {
  const rs = (Array.isArray(reads) ? reads : []).filter(Boolean).map((r) => {
    let c = Number(r.year_confidence);
    if (!Number.isFinite(c)) c = 0.6; // no confidence given: never "sure"
    if (c > 1) c /= 100;
    return { year: nmYear(r.year, maxYear), c: Math.max(0, Math.min(1, c)), alts: (Array.isArray(r.year_alternatives) ? r.year_alternatives : []).map((x) => nmYear(x, maxYear)).filter(Boolean) };
  }).filter((r) => r.year);
  if (!rs.length) return { year: null, sure: false, confidence: 0, options: [], source: 'none', disagree: false };
  const last = rs[rs.length - 1];
  const disagree = rs.some((r) => r !== last && r.year !== last.year && r.c >= threshold); // a confident other read
  // any read that names another possible year is evidence of doubt (models give 0.95 AND an alternative)
  const sure = last.c >= threshold && !disagree && !rs.some((r) => r.alts.some((a) => a !== last.year));
  const options = [];
  const add = (y) => { if (y && +y <= maxYear && !options.includes(y)) options.push(y); };
  add(last.year);
  if (!sure) {
    for (const r of rs.slice(0, -1).reverse()) add(r.year);
    for (const r of [...rs].reverse()) r.alts.forEach(add);
    if (options.length === 1) confusableYears(last.year).forEach(add);
  }
  return { year: last.year, sure, confidence: last.c, options: options.slice(0, 4), source: 'read', disagree };
}

const NM_SET_RE = /\b(bu|brilliant|proof|pr|be|set|coffret|fdc|unc(irculated)?|mint set|prestige|specimen)\b/i;

/** True when a Numista issue comes from a collector set (BU, Proof, coffret), not from circulation. */
export function isSetIssue(issue) {
  return !!(issue && issue.comment && NM_SET_RE.test(String(issue.comment)));
}

/** True when every issue of `year` in the list is a set issue (the coin never circulated that year). */
export function yearOnlyInSets(issues, year) {
  const ofYear = (issues || []).filter((i) => String(i.year) === String(year));
  return ofYear.length > 0 && ofYear.every(isSetIssue);
}


// ---- v2.6 metal value ----
export const TROY_OUNCE_G = 31.1034768;
/** "Silver (.835)" + 12 g -> {metal:'silver', symbol:'XAG', fineness:.835, fine_grams:10.02}. Null when the catalogue text
 *  gives no fineness, or when the coin is plated, clad or bimetallic (then weight x fineness would be wrong). */
export function metalContent(composition, weight) {
  const t = String(composition || ''), w = Number(weight);
  if (!(w > 0) || /plat(?:ed|ing)|clad|gilt|gilded|bimetal|cent(?:er|re)|ring|core|nordic/i.test(t)) return null;
  const m = t.match(/^\s*(silver|gold|platinum)\s*\(?\s*(?:0?\.(\d{3,4})|(\d{3})(?:\s*‰|\/1000))/i);
  if (!m) return null;
  const metal = m[1].toLowerCase(), fineness = Number('0.' + (m[2] || m[3]));
  return { metal, symbol: { silver: 'XAG', gold: 'XAU', platinum: 'XPT' }[metal], fineness, fine_grams: Math.round(w * fineness * 1000) / 1000 };
}
/** Fine grams x spot (USD per troy ounce) x rate (currency per USD) -> money, 2 decimals. */
export function metalValue(fineGrams, spotUsdOz, perUsd) {
  const v = (Number(fineGrams) / TROY_OUNCE_G) * Number(spotUsdOz) * Number(perUsd);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
}
/** Which issue of that year? A read mint letter decides; several mints and no letter -> the largest mintage, flagged. */
export function pickIssue(issues, year, mint = '', fromSet = false) {
  const y = (issues || []).filter((i) => String(i.year) === String(year));
  const pool = y.filter((i) => !!i.set === !!fromSet);
  const list = pool.length ? pool : y;
  if (!list.length) return { issue: null, mint_status: 'none', mints: [] };
  const mints = [...new Set(list.map((i) => i.mint_letter).filter(Boolean))];
  const want = String(mint || '').trim().toUpperCase();
  const hit = want && list.find((i) => String(i.mint_letter || '').toUpperCase() === want);
  if (hit) return { issue: hit, mint_status: 'read', mints };
  if (mints.length < 2) return { issue: list[0], mint_status: mints.length ? 'only' : 'none', mints };
  return { issue: [...list].sort((a, b) => (b.mintage || 0) - (a.mintage || 0))[0], mint_status: 'unread', mints };
}
