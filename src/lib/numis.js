// lib/numis.js (Builder P). Pure helpers shared by the client bundle, the Cloudflare Worker (worker/src/index.js
// imports this file) and tools/check.mjs. No DOM, no fetch, no imports.
// Numista grade scale (verified live 2026-12-21 on /v3/types/{id}/issues/{issue}/prices): g vg f vf xf au unc.

export const NUMISTA_GRADES = ['g', 'vg', 'f', 'vf', 'xf', 'au', 'unc'];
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

/**
 * Value from Numista grade prices + the face-value rule.
 * prices: [{grade, price}] in `currency`; grade: Numista code or null (null -> 'vf', the usual flea-market grade);
 * face: faceValueInfo(type). Rule: an everyday circulation coin is worth its face value unless Numista's price for
 * the grade is higher. Face value is only compared when it is in the same currency as the prices.
 * -> {low, mid, high, grade, basis:'numista'|'face_value'|null, face_only:boolean}
 */
export function valueFromGrades(prices, grade, face = null, currency = null) {
  const map = {};
  for (const p of Array.isArray(prices) ? prices : []) {
    const v = Number(p?.price);
    if (NUMISTA_GRADES.includes(p?.grade) && Number.isFinite(v)) map[p.grade] = v;
  }
  const g = NUMISTA_GRADES.includes(grade) ? grade : 'vf';
  const i = nmGradeIdx(g);
  let mid = nmPriceNear(map, g);
  let low = i > 0 ? nmPriceNear(map, NUMISTA_GRADES[i - 1]) : mid;
  let high = i < NUMISTA_GRADES.length - 1 ? nmPriceNear(map, NUMISTA_GRADES[i + 1]) : mid;
  const faceOk = face?.applies && face.value != null && (!currency || !face.currency || face.currency === currency);
  if (mid == null && !faceOk) return { low: null, mid: null, high: null, grade: g, basis: null, face_only: false };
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
  const r2 = (x) => Math.round(x * 100) / 100;
  return { low: r2(low), mid: r2(mid), high: r2(high), grade: g, basis, face_only: basis === 'face_value' && low === high };
}

function nmTokens(s) {
  return String(s ?? '').toLowerCase().replace(/euros?\b/g, 'euro').replace(/cents?\b/g, 'cent')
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
