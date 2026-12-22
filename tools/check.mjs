#!/usr/bin/env node
// tools/check.mjs (Builder B). Fails (exit 1) on: missing outputs, import statements left in outputs,
// key-like strings anywhere in outputs or src, JS syntax errors in the bundle, or a failing deal self-test.
import { readFileSync, existsSync, writeFileSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const oks = [];
const ok = (m) => oks.push(m);
const fail = (m) => fails.push(m);

// Key-like patterns (Google API keys, OpenRouter keys, generic sk- keys, bearer tokens).
const KEY_RES = [
  [/AIza[0-9A-Za-z_\-]{20,}/, 'Google API key (AIza…)'],
  [/sk-or-[0-9A-Za-z_\-]{8,}/, 'OpenRouter key (sk-or-…)'],
  [/sk-ant-[0-9A-Za-z_\-]{8,}/, 'Anthropic key (sk-ant-…)'],
  [/\bsk-[A-Za-z0-9]{32,}/, 'secret key (sk-…)'],
  [/Bearer\s+[A-Za-z0-9_\-.]{24,}/, 'hard-coded bearer token'],
];
function scanKeys(label, text) {
  for (const [re, what] of KEY_RES) if (re.test(text)) fail(`${label}: contains a ${what}`);
}

// ---- outputs ----
const OUTS = { pages: 'docs/index.html', artifact: 'dist/artifact/index.html' };
for (const [target, rel] of Object.entries(OUTS)) {
  const p = join(ROOT, rel);
  if (!existsSync(p)) { fail(`missing output ${rel}`); continue; }
  const html = readFileSync(p, 'utf8');
  ok(`${rel} exists (${(html.length / 1024) | 0} KB)`);
  scanKeys(rel, html);
  if (!html.includes(`globalThis.TARGET=${JSON.stringify(target)}`)) fail(`${rel}: TARGET is not "${target}"`);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  for (const [, attrs] of scripts) if (/\bsrc=["'](?!https?:)/i.test(attrs)) fail(`${rel}: local <script src> left: ${attrs.trim()}`);
  if (/<link[^>]+href=["']\.?\/?[\w-]+\.css["']/i.test(html)) fail(`${rel}: local stylesheet link left`);
  const js = scripts.map((m) => m[2]).join('\n');
  // "import " statements or dynamic import() left in the inline JS
  const importLine = js.split('\n').find((l) => /^\s*import\s+[\w{*'"]/.test(l) || /(^|[^\w.$@])import\s*\(/.test(l));
  if (importLine) fail(`${rel}: import left in output: ${importLine.trim().slice(0, 100)}`);
  else ok(`${rel}: no imports left`);
  // syntax check of each inline module
  const dir = mkdtempSync(join(tmpdir(), 'loupe-check-'));
  scripts.forEach(([, attrs, body], i) => {
    if (!body.trim()) return;
    const f = join(dir, `s${i}.${/type=["']module/.test(attrs) ? 'mjs' : 'js'}`);
    writeFileSync(f, body);
    try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
    catch (e) { fail(`${rel}: script ${i} has a syntax error:\n${String(e.stderr || e.message).split('\n').slice(0, 6).join('\n')}`); }
  });
}

// ---- src key scan (never commit keys) ----
function walk(d) {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
for (const dir of ['src', 'tools', 'worker']) {
  const d = join(ROOT, dir);
  if (!existsSync(d)) continue;
  for (const f of walk(d)) if (/\.(js|mjs|html|css|md|json|toml)$/.test(f) && !f.includes('node_modules') && !f.includes('.wrangler')) {
    const t = readFileSync(f, 'utf8');
    if (f.endsWith('check.mjs')) continue; // contains the patterns themselves
    scanKeys(f.slice(ROOT.length + 1), t);
  }
}

// ---- deal self-test ----
try {
  const { computeDeal, feeFor } = await import(pathToFileURL(join(ROOT, 'src/lib/deal.js')).href);
  const base = { category: 'watch', confidence_pct: 85, value_low: 200, value_mid: 220, value_high: 240, original_pct: 97, checks: [{ label: 'Logo', status: 'ok' }] };
  const T = (name, got, want) => (got === want ? ok(`deal: ${name}`) : fail(`deal: ${name}: got ${got}, want ${want}`));
  const near = (a, b) => Math.abs(a - b) < 0.02;
  // basis = 200 + 20*.85 = 217; ebay watch 15 % -> 184.45 - 8 - .40 = 176.05; /1.5 = 117.37; open .75 -> 88.03
  const d1 = computeDeal({ ...base, ask: 5 }, {});
  T('Ruhla $5 is BUY', d1.verdict, 'BUY');
  T('basis 217', d1.basis, 217);
  T('net 176.05', near(d1.net, 176.05), true);
  T('max_pay 117.37', d1.max_pay, 117.37);
  T('open_with 88.03', d1.open_with, 88.03);
  T('fee_pct 15', d1.fee_pct, 15);
  T('ask 100 is NEGOTIATE', computeDeal({ ...base, ask: 100 }).verdict, 'NEGOTIATE');
  T('ask 170 is PASS', computeDeal({ ...base, ask: 170 }).verdict, 'PASS');
  T('no ask -> null verdict, max_pay kept', computeDeal({ ...base, ask: null }).verdict === null && computeDeal({ ...base }).max_pay === 117.37, true);
  T('conf 30 -> CANT_TELL', computeDeal({ ...base, confidence_pct: 30, ask: 5 }).verdict, 'CANT_TELL');
  T('mid null -> CANT_TELL', computeDeal({ ...base, value_mid: null, value_low: null, ask: 5 }).verdict, 'CANT_TELL');
  T('failed check -> PASS', computeDeal({ ...base, ask: 5, checks: [{ label: 'Dial', status: 'fail' }] }).verdict, 'PASS');
  T('original 60 -> NEGOTIATE not BUY', computeDeal({ ...base, ask: 5, original_pct: 60 }).verdict, 'NEGOTIATE');
  T('conf 60 low ask -> BUY', computeDeal({ ...base, confidence_pct: 60, ask: 5 }).verdict, 'BUY');
  T('roi 100 % halves', computeDeal({ ...base, ask: 5 }, { roi: 1 }).max_pay, 88.03);
  T('fee override 10 %', computeDeal({ ...base, ask: 5 }, { fee_pct: 10 }).fee_pct, 10);
  T('ebay watch tier 1500', near(feeFor(1500, 'watch').fee, 150 + 32.5), true);
  T('ebay coin tier 8000', near(feeFor(8000, 'coin').fee, 993.75 + 11.75), true);
  T('order fee <= $10 is .30', feeFor(9, 'coin').orderFee, 0.3);
  T('chrono24 6.5 %', near(feeFor(1000, 'watch', 'chrono24').fee, 65), true);
} catch (e) {
  fail('deal self-test crashed: ' + (e.stack || e.message));
}

// ---- precise engine: face-value rule + grade mapping (Builder P) ----
try {
  const N = await import(pathToFileURL(join(ROOT, 'src/lib/numis.js')).href);
  const T = (name, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? ok(`numis: ${name}`) : fail(`numis: ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`));
  // grade mapping
  for (const [txt, want] of [['VF', 'vf'], ['Very Fine', 'vf'], ['VF-20', 'vf'], ['XF/EF', 'xf'], ['Extremely fine', 'xf'], ['about uncirculated', 'au'],
    ['AU-55', 'au'], ['MS-63', 'unc'], ['BU', 'unc'], ['Uncirculated', 'unc'], ['F-12', 'f'], ['fine', 'f'], ['VG', 'vg'], ['very good', 'vg'],
    ['G-4', 'g'], ['good', 'g'], ['worn', 'g'], ['uncertain', null], ['', null]]) T(`grade "${txt}"`, N.gradeFromText(txt), want);
  T('grade from 80 %', N.gradeFromText('', 80), 'xf');
  T('grade from 30 %', N.gradeFromText(null, 30), 'vg');
  // face-value rule: a real Numista type shape (20 Euro Cents, Germany, verified live 2026-12-21)
  const euro20 = { object_type: { name: 'Standard circulation coins' }, value: { text: '20 Euro Cents', numeric_value: 0.2, currency: { name: 'Euro', full_name: 'Euro (2002-date)' } }, demonetization: { is_demonetized: false } };
  const face = N.faceValueInfo(euro20);
  T('20c euro face rule applies', face, { applies: true, value: 0.2, currency: 'EUR', text: '20 Euro Cents' });
  const pr = [{ grade: 'g', price: 0.2 }, { grade: 'vf', price: 0.2 }, { grade: 'xf', price: 0.2 }, { grade: 'au', price: 0.5 }, { grade: 'unc', price: 0.8 }];
  const pick = (v) => ({ low: v.low, mid: v.mid, high: v.high, grade: v.grade, basis: v.basis, face_only: v.face_only });
  T('20c VF = €0.20 face value', pick(N.valueFromGrades(pr, 'vf', face, 'EUR')), { low: 0.2, mid: 0.2, high: 0.2, grade: 'vf', basis: 'face_value', face_only: true });
  T('20c no grade -> VF -> €0.20', N.valueFromGrades(pr, null, face, 'EUR').mid, 0.2);
  T('20c UNC: Numista says more (0.80)', pick(N.valueFromGrades(pr, 'unc', face, 'EUR')), { low: 0.5, mid: 0.8, high: 0.8, grade: 'unc', basis: 'numista', face_only: false });
  T('20c no Numista prices -> face €0.20', N.valueFromGrades([], 'vf', face, 'EUR').mid, 0.2);
  T('Numista below face is floored at face', N.valueFromGrades([{ grade: 'vf', price: 0.1 }], 'vf', face, 'EUR').mid, 0.2);
  T('face not compared across currencies', pick(N.valueFromGrades([{ grade: 'vf', price: 0.22 }], 'vf', face, 'USD')), { low: 0.22, mid: 0.22, high: 0.22, grade: 'vf', basis: 'numista', face_only: false });
  T('€2 commemorative: no face rule', N.faceValueInfo({ ...euro20, object_type: { name: 'Circulating commemorative coins' } }).applies, false);
  T('demonetised coin: no face rule', N.faceValueInfo({ ...euro20, value: { numeric_value: 1, currency: { name: 'Mark' } }, demonetization: { is_demonetized: true } }).applies, false);
  T('no prices, no face -> null', N.valueFromGrades([], 'vf', null, 'EUR').mid, null);
  // candidate ranking
  const de = { title: '20 Euro Cents (1st map)', issuer: { name: 'Germany, Federal Republic of' }, min_year: 2002, max_year: 2007, object_type: { name: 'Standard circulation coins' } };
  const at = { ...de, issuer: { name: 'Austria' } };
  const clues = { q: '20 euro cent', country: 'Germany', year: '2004' };
  T('Germany 20c ranks above Austria', N.candidateScore(de, clues) > N.candidateScore(at, clues), true);
  T('Germany 20c is a strong match', N.matchWord(N.candidateScore(de, clues)), 'Strong match');
  // v2.3 exact match from physical clues (Mo's French 20c, 2008, national side only)
  T('euro value from title 20c', N.euroValueFromTitle('20 Euro Cents (2nd map)'), 0.2);
  T('euro value from title 1c', N.euroValueFromTitle('1 Euro Cent'), 0.01);
  T('euro value from title 2 euro', N.euroValueFromTitle('2 Euro (Semeuse)'), 2);
  T('non-euro title -> null', N.euroValueFromTitle('5 Francs'), null);
  T('Nordic gold + Spanish flower = 20c', N.euroValuesFromPhysical({ metal: 'nordic_gold', edge: 'spanish_flower' }).values, [0.2]);
  T('7 notches alone = 20c', N.euroValuesFromPhysical({ metal: 'unknown', edge: 'unknown', notches: 7 }).values, [0.2]);
  T('Nordic gold + scallops = 10c or 50c', N.euroValuesFromPhysical({ metal: 'nordic_gold', edge: 'fine_scallops' }).values, [0.1, 0.5]);
  T('scallops + 24 mm = 50c', N.euroValuesFromPhysical({ metal: 'nordic_gold', edge: 'fine_scallops', size_mm: 24 }).values, [0.5]);
  T('copper + groove = 2c', N.euroValuesFromPhysical({ metal: 'copper', edge: 'groove' }).values, [0.02]);
  T('copper smooth = 1c/2c/5c (round outline is no proof)', N.euroValuesFromPhysical({ metal: 'copper', edge: 'smooth' }).values, [0.01, 0.02, 0.05]);
  T('copper + Spanish flower conflict -> outline wins', N.euroValuesFromPhysical({ metal: 'copper', edge: 'spanish_flower' }).values, [0.2]);
  T('gold centre bimetal = €1', N.euroValuesFromPhysical({ metal: 'bimetal_gold_centre' }).values, [1]);
  T('no clue -> null', N.euroValuesFromPhysical({ metal: 'unknown', edge: 'smooth' }).values, null);
  const fr = (title, min, max, ot = 'Standard circulation coins') => ({ title, issuer: { name: 'France' }, min_year: min, max_year: max, object_type: { name: ot } });
  const frTypes = [fr('10 Euro Cents (2nd map)', 2007, 2023), fr('1 Euro Cent', 1999, 2026), fr('2 Euro Cents', 1999, 2026), fr('5 Euro Cents', 1999, 2026),
    fr('20 Euro Cents (2nd map)', 2007, 2023), fr('50 Euro Cents (2nd map)', 2007, 2023), fr('20 Euro Cents (1st map)', 1999, 2006)];
  const v20 = N.euroValuesFromPhysical({ metal: 'nordic_gold', edge: 'spanish_flower' }).values;
  const r20 = N.rankCandidates(frTypes, { q: '20 euro cent', country: 'France', year: '2008', values: v20, hidden: true, issuer_matched: true });
  T('FR 2008 gold + flower -> exact', r20.exact, true);
  T('FR exact is 20c 2nd map', r20.list[0].type.title, '20 Euro Cents (2nd map)');
  T('no copper coin left for a gold coin', r20.list.some((c) => /^(1|2|5) Euro Cents?$/.test(c.type.title)), false);
  const r1050 = N.rankCandidates(frTypes, { q: 'euro cent', country: 'France', year: '2008', values: [0.1, 0.5], hidden: true, issuer_matched: true });
  T('10c/50c without size -> not exact', r1050.exact, false);
  T('10c/50c -> only the 2 possible', r1050.list.filter((c) => c.fits).map((c) => c.type.title).sort(), ['10 Euro Cents (2nd map)', '50 Euro Cents (2nd map)']);
  T('ambiguous -> never "Strong"', r1050.list.every((c) => N.matchWord(c.score) !== 'Strong match'), true);
  const rOld = N.rankCandidates(frTypes, { q: 'euro cent', country: 'France', year: '2008', values: null, hidden: true, issuer_matched: true });
  T('no physical clue -> no exact, nothing Strong', !rOld.exact && rOld.list.every((c) => N.matchWord(c.score) !== 'Strong match'), true);
  const rDe = N.rankCandidates([de, { ...de, title: '20 Euro Cents (2nd map)', min_year: 2007, max_year: 2025 }, at], { q: '20 euro cent', country: 'Germany', year: '2004', values: [0.2], value_known: true });
  T('German 20c both sides -> exact 1st map', rDe.exact && rDe.list[0].type.title === '20 Euro Cents (1st map)' && /germany/i.test(rDe.list[0].type.issuer.name), true);
  const notes = [{ title: '10 Mark', issuer: { name: 'Germany, Democratic Republic' }, min_year: 1971, max_year: 1971, object_type: { name: 'Standard banknote' } }];
  T('banknotes: no euro filter, still listed', N.rankCandidates(notes, { q: '10 mark', country: 'Germany', year: '1971', values: null }).list.length, 1);
  T('comp stats drop outliers', N.compStats([1, 10, 11, 12, 13, 14, 100]), { n: 5, low: 11, median: 12, high: 13 });
} catch (e) {
  fail('numis self-test crashed: ' + (e.stack || e.message));
}

// ---- v2.5 accuracy: year you can trust, face value for worn coins, explicit currency, one marker per piece ----
try {
  const N = await import(pathToFileURL(join(ROOT, 'src/lib/numis.js')).href);
  const S = await import(pathToFileURL(join(ROOT, 'src/lib/schema.js')).href);
  const SH = await import(pathToFileURL(join(ROOT, 'src/ui/sheet.js')).href);
  const H = await import(pathToFileURL(join(ROOT, 'src/ui/hud.js')).href);
  const T = (name, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? ok(`v2.5: ${name}`) : fail(`v2.5: ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`));
  const face = { applies: true, value: 0.2, currency: 'EUR', text: '20 Euro Cents' };
  // B. Mo's bug: France 20c 1st map, 2003 = BU-set issue only, UNC price only (Numista live 2026-12-22: €2.13 / $2.28)
  const bu = [{ grade: 'unc', price: 2.13 }];
  T('1st-map 2003 BU-set price, worn XF coin -> face €0.20', N.valueFromGrades(bu, 'xf', face, 'EUR', { set_issue: true }).mid, 0.2);
  T('UNC-only price never prices a worn VF coin', N.valueFromGrades(bu, 'vf', face, 'EUR').basis, 'face_value');
  T('set price used only when the user says "from a set"', N.valueFromGrades(bu, 'unc', face, 'EUR', { set_issue: true, from_set: true }).mid, 2.13);
  T('common date with VF €0.30 -> still face value', N.valueFromGrades([{ grade: 'f', price: 0.3 }, { grade: 'vf', price: 0.3 }], 'vf', face, 'EUR').mid, 0.2);
  const sc = N.valueFromGrades([{ grade: 'f', price: 4 }, { grade: 'vf', price: 6 }, { grade: 'xf', price: 9 }], 'vf', face, 'EUR');
  T('scarce date (F/VF >= 3x face) -> Numista price, flagged', [sc.mid, sc.basis, sc.scarce, sc.price_grade], [6, 'numista', true, 'vf']);
  T('isSetIssue BU set / Proof / plain', [N.isSetIssue({ comment: 'BU set' }), N.isSetIssue({ comment: 'Proof' }), N.isSetIssue({ comment: null })], [true, true, false]);
  const frIssues = [{ year: 2002, comment: null }, { year: 2003, comment: 'BU set' }, { year: 2003, comment: 'Proof' }, { year: 2008, comment: null }, { year: 2008, comment: 'BU set' }];
  T('France 20c 2003 exists only in sets', N.yearOnlyInSets(frIssues, '2003'), true);
  T('France 20c 2008 circulated', N.yearOnlyInSets(frIssues, '2008'), false);
  // A. year reading
  T('confusable 2008 -> 2003', N.confusableYears('2008'), ['2003']);
  const r1 = N.resolveYear([{ year: '2003', year_confidence: 0.7 }], { maxYear: 2027 });
  T('one 70 % read of 2003 -> unsure, asks 2003 or 2008', [r1.sure, r1.options], [false, ['2003', '2008']]);
  const r2 = N.resolveYear([{ year: '2003', year_confidence: 0.8 }, { year: '2008', year_confidence: 0.96 }], { maxYear: 2027 });
  T('zoomed 96 % read beats a blurry 80 % frame read', [r2.year, r2.sure], ['2008', true]);
  const r3 = N.resolveYear([{ year: '2003', year_confidence: 0.95 }, { year: '2008', year_confidence: 0.93 }], { maxYear: 2027 });
  T('two confident reads disagree -> unsure, both offered', [r3.sure, r3.options], [false, ['2008', '2003']]);
  const r4 = N.resolveYear([{ year: '2008', year_confidence: 0.95, year_alternatives: ['2003'] }], { maxYear: 2027 });
  T('reader lists an alternative -> never sure', [r4.sure, r4.options], [false, ['2008', '2003']]);
  const r5 = N.resolveYear([{ year: '2003', year_confidence: 0.95, year_alternatives: ['2008'] }, { year: '2003', year_confidence: 0.95 }], { maxYear: 2027 });
  T('Mo fixture: frame 2003 (95 %, alt 2008) + crop 2003 -> unsure 2003/2008', [r5.sure, r5.options], [false, ['2003', '2008']]);
  T('no year read -> none', N.resolveYear([{ year: '' }]).source, 'none');
  T('year confidence missing -> not sure', N.resolveYear([{ year: '2008' }]).sure, false);
  // D. dedupe: Mo's single coin had pins "1" and "2" on the same spot
  const coinA = [300, 380, 600, 700], coinB = [305, 390, 610, 705];
  T('IoU of near-identical boxes > 0.5', S.boxIoU(coinA, coinB) > 0.5, true);
  T('two checks on one coin -> 1 marker', S.dedupeBoxes([{ box_2d: coinA }, { box_2d: coinB }]).length, 1);
  T('small date box inside the coin stays its own pin', S.dedupeBoxes([{ box_2d: coinA }, { box_2d: [450, 450, 600, 650] }]).length, 2);
  T('tray: same piece boxed twice -> 1 item', S.normalizeTray({ items: [{ guess: 'coin', box_2d: coinA }, { guess: 'coin', box_2d: coinB }, { guess: 'watch', box_2d: [50, 50, 250, 250] }] }).items.length, 2);
  // C. currency: a EUR figure is printed with €, never $
  const eur = H.uiMoney(0.2, 'EUR');
  T('EUR 0.20 formats with € and 2 decimals', /€/.test(eur) && !/\$/.test(eur) && /0[.,]20/.test(eur), true);
  const aEur = { engine: 'precise', currency: 'EUR', value_low: 0.2, value_mid: 0.2, value_high: 0.2, price_basis: 'face_value', face_value: { value: 0.2, currency: 'EUR' },
    fx: { from: 'EUR', to: 'USD', rate: 1.07, source: 'ECB (frankfurter.dev)', date: '2026-12-22' }, ask: null };
  const fxh = SH.fxNoteHtml(aEur);
  T('conversion names the rate and source', /1 EUR = 1\.07 USD/.test(fxh) && /ECB/.test(fxh), true);
  T('converted asking price is explained', /Your asking/.test(SH.fxNoteHtml({ ...aEur, ask: 4.67, ask_converted: { value: 5, currency: 'USD', rate: 1.07 } })), true);
  // E. no "0 $": no asking price, worthless-to-flip, face value
  const kn0 = SH.keyNumsHtml({ ...aEur, price_basis: 'catalogue', face_value: null, currency: 'USD', value_mid: 2.28, value_low: 2.28, value_high: 2.28 }, { max_pay: 0, open_with: 0 });
  T('no asking + max 0 -> no "0 $"', /\b0\s?\$|\$\s?0\b(?![.,]\d)/.test(kn0.replace(/<[^>]+>/g, ' ')), false);
  T('max 0 -> "Not worth flipping"', /Not worth flipping/.test(kn0), true);
  const knNoAsk = SH.keyNumsHtml({ ...aEur, price_basis: 'catalogue', face_value: null, value_mid: 50, value_low: 40, value_high: 60 }, { max_pay: 20 });
  T('no asking -> no "Pay up to"', /Pay up to/.test(knNoAsk), false);
  T('face value -> "Pay no more than face value"', /Pay no more than face value/.test(SH.keyNumsHtml(aEur, { max_pay: 0 })), true);
  // year-ambiguity UI
  const yc = SH.yearCheckHtml({ ...aEur, value_mid: null, year_check: { options: ['2008', '2003'], same: false } });
  T('unsure year -> chips 2008, 2003 + Other', [/data-year="2008"/.test(yc), /data-year="2003"/.test(yc), /data-year-other/.test(yc), /Price after you confirm/.test(yc)], [true, true, true, true]);
  T('same price for both years is said', /Same price for 2008 and 2003/.test(SH.yearCheckHtml({ ...aEur, year_check: { options: ['2008', '2003'], same: true } })), true);
  T('no year check -> no chips', SH.yearCheckHtml(aEur), '');
  const rf = SH.readFieldsHtml({ fields: { year: { value: null, status: 'unsure', options: ['2008', '2003'] }, country: { value: 'France', status: 'read' } } });
  T('read vs confirmed is labelled', /2008 or 2003\?/.test(rf) && /not sure, please confirm/.test(rf) && /read from the photo/.test(rf), true);
  // static: the coin is re-read from a full-resolution crop, at temperature 0, cached by image hash
  const pz = readFileSync(join(ROOT, 'src/engine/precise.js'), 'utf8'), wk = readFileSync(join(ROOT, 'worker/src/index.js'), 'utf8');
  T('precise crops the coin from the full photo', /cropBox\(photos\[0\], clues\.item_box, \{ pad: 0\.08, min: 1024/.test(pz), true);
  T('precise zooms the date when unsure', /mode: 'date'|readCrop\(d, 'date'\)/.test(pz), true);
  T('worker reads at temperature 0', /temperature: 0, responseMimeType/.test(wk), true);
  T('worker caches /identify by image hash', /sha256Hex\(\[IDENTIFY_VERSION/.test(wk), true);
  T('worker prices in the coin currency', /priceCur = face\.applies && face\.currency \? face\.currency : currency/.test(wk), true);
  T('sheet peek has no second "Add the asking price"', /Add the asking price for a verdict/.test(readFileSync(join(ROOT, 'src/ui/sheet.js'), 'utf8')), false);
} catch (e) {
  fail('v2.5 check crashed: ' + (e.stack || e.message));
}

// ---- demo verdicts match the spec table ----
try {
  const { DEMO_ITEMS } = await import(pathToFileURL(join(ROOT, 'src/engine/demo.js')).href);
  const { normalize } = await import(pathToFileURL(join(ROOT, 'src/lib/schema.js')).href);
  const { computeDeal } = await import(pathToFileURL(join(ROOT, 'src/lib/deal.js')).href);
  for (const it of DEMO_ITEMS) {
    const v = computeDeal(normalize(it.raw, { ask: it.ask, engine: 'demo' }), {}).verdict;
    if (v === it.expect) ok(`demo ${it.id}: ${v}`); else fail(`demo ${it.id}: got ${v}, want ${it.expect}`);
  }
} catch (e) {
  fail('demo check crashed: ' + (e.stack || e.message));
}


// ---- v2.4 market parser (worker/src/market.js) + price source rendering (src/ui/sheet.js) ----
try {
  const M = await import(pathToFileURL(join(ROOT, 'worker/src/market.js')).href);
  const S = await import(pathToFileURL(join(ROOT, 'src/ui/sheet.js')).href);
  const T = (name, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? ok(`market: ${name}`) : fail(`market: ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`));
  T('query dedups brand', M.marketQuery({ brand: 'Ruhla', model: 'Ruhla Eurochron', ref: '24-31' }), 'Ruhla Eurochron 24-31');
  T('query uses the name when no model was read', M.marketQuery({ brand: 'Ruhla', name: 'Ruhla Eurochron quartz watch' }), 'Ruhla Eurochron quartz');
  T('query falls back to name', M.marketQuery({ name: 'Omega Seamaster 1960s' }), 'Omega Seamaster 1960s');
  T('site names', [M.siteName('https://www.chrono24.de/x'), M.siteName('https://www.ebay.co.uk/itm/1'), M.siteName('https://auction.catawiki.com/l/1'), M.siteName('https://shop.example.org/a')], ['Chrono24', 'eBay', 'Catawiki', 'shop.example.org']);
  const links = M.marketSearchLinks('Ruhla Eurochron', 'watch');
  T('search links: Chrono24 + eBay sold + Catawiki', links.map((l) => l.site), ['Chrono24', 'eBay', 'Catawiki']);
  T('eBay link is a SOLD search', /LH_Sold=1&LH_Complete=1/.test(links[1].url) && /_nkw=Ruhla%20Eurochron/.test(links[1].url), true);
  T('price in text: 154', M.priceInText(154, 'Ruhla Listing: $154 Ruhla eurochron'), true);
  T('price in text: 1.234,50', M.priceInText(1234.5, 'Zuschlag 1.234,50 €'), true);
  T('price in text: 1,250', M.priceInText(1250, 'Sold for $1,250 on'), true);
  T('price not in text -> false', M.priceInText(999, 'Ruhla Listing: $154'), false);
  T('price 15 not matched inside 154', M.priceInText(15, 'Listing: $154'), false);
  // grounded provider: lines pinned to groundingChunks through groundingSupports; ungrounded lines dropped
  const gText = '120 | EUR | sold | 2026-10 | Catawiki | Ruhla Eurochron chronograph\n154 | USD | asking | | Chrono24 | Ruhla eurochron NOS\n999 | EUR | sold | 2026-01 | Nowhere | made up line';
  const gm = {
    groundingChunks: [{ web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AAA', title: 'catawiki.com' } }, { web: { uri: 'https://www.chrono24.com/ruhla/eurochron--id1.htm', title: 'chrono24.com' } }],
    groundingSupports: [{ segment: { startIndex: 0, endIndex: 56, text: '120 | EUR | sold | 2026-10 | Catawiki | Ruhla Eurochron chronograph' }, groundingChunkIndices: [0] },
      { segment: { text: 'Chrono24 | Ruhla eurochron NOS' }, groundingChunkIndices: [1] }],
  };
  const g = M.parseGroundedText(gText, gm);
  T('grounded: 2 lines kept, invented line dropped', g.map((x) => [x.price, x.currency, x.kind, x.url]), [[120, 'EUR', 'sold', gm.groundingChunks[0].web.uri], [154, 'USD', 'asking', 'https://www.chrono24.com/ruhla/eurochron--id1.htm']]);
  T('grounded: no metadata -> nothing', M.parseGroundedText(gText, {}).length, 0);
  // search provider: URL always from results[i]; price must be in that result's text; parts/other models dropped
  const results = [
    { title: 'Ruhla eurochron for $154 - Chrono24', url: 'https://www.chrono24.com/a--id5.htm', snippet: 'Ruhla Listing: $154 Ruhla eurochron 1980s' },
    { title: 'Ruhla Eurochron men\'s watch - Catawiki', url: 'https://www.catawiki.com/en/l/1', snippet: 'Final bid € 120. Closed 2026-10.' },
    { title: 'Ruhla case only', url: 'https://www.ebay.de/itm/2', snippet: 'Gehäuse 25 EUR' },
  ];
  const ext = { items: [{ i: 0, price: 154, currency: 'USD', kind: 'asking', date: '', match: 'same' }, { i: 1, price: 120, currency: 'EUR', kind: 'sold', date: '2026-10', match: 'same' },
    { i: 2, price: 25, currency: 'EUR', kind: 'asking', match: 'part' }, { i: 1, price: 300, currency: 'EUR', kind: 'sold', match: 'same' }, { i: 9, price: 50, currency: 'EUR', kind: 'sold', match: 'same' }] };
  const items = M.itemsFromExtraction(ext, results);
  T('extraction: invented price, part and bad index dropped', items.map((x) => [x.price, x.kind, x.site, x.url]), [[154, 'asking', 'Chrono24', results[0].url], [120, 'sold', 'Catawiki', results[1].url]]);
  const fx = { source: 'test', date: '2026-12-22', rates: { EUR: 1, USD: 0.9 } };
  const sum = M.summarizeMarket(items, fx);
  T('summary: mixed basis, EUR, FX noted', [sum.basis, sum.n, sum.low, sum.mid, sum.high, /USD to EUR/.test(sum.fx_note || '')], ['mixed', 2, 125, 129, 134, true]);
  const sold = M.summarizeMarket([...items, { ...items[1], url: 'https://www.ebay.com/itm/9', price: 100, site: 'eBay' }], fx);
  T('summary: 2+ sold -> sold basis uses sold only', [sold.basis, sold.n, sold.mid], ['sold', 2, 110]);
  T('summary: nothing -> none', [M.summarizeMarket([], fx).basis, M.summarizeMarket([], fx).mid], ['none', null]);
  T('basis label', M.marketBasisLabel('sold', 4), '4 sold results');
  // rendering: coin (Numista type page), face value, watch top 3 + "see all", watch fallback with search links
  const cat = { title: '20 Euro Cents (1st map)', issuer: 'Germany', url: 'https://en.numista.com/catalogue/pieces109.html', checked_at: '2026-12-22T10:00:00Z', grade: 'vf' };
  const coin = S.priceSourceHtml({ engine: 'precise', price_basis: 'catalogue', catalogue: cat, grade_prices: { grade: 'vf' } });
  T('coin: Numista type page link, new tab', /href="https:\/\/en\.numista\.com\/catalogue\/pieces109\.html" target="_blank" rel="noopener"/.test(coin), true);
  T('coin: says catalogue guide + checked date', /Catalogue guide/.test(coin) && /checked 2026-12-22/.test(coin), true);
  const face = S.priceSourceHtml({ engine: 'precise', price_basis: 'face_value', catalogue: cat });
  T('face value: legal tender + Numista link', /Face value \(legal tender\)/.test(face) && /pieces109\.html/.test(face), true);
  const mkt = { status: 'ok', n: 2, basis: 'mixed', basis_label: M.marketBasisLabel('mixed', 2), sources: [...items, { ...items[1], url: 'https://www.ebay.com/itm/9', site: 'eBay' }, { ...items[1], url: 'https://www.ebay.com/itm/10', site: 'eBay' }], search_links: links, checked_at: '2026-12-22T11:00:00Z', fx_note: sum.fx_note };
  const w = S.priceSourceHtml({ engine: 'precise', price_basis: 'market_asking', market: mkt });
  T('watch: top 3 source links only', (w.match(/<li>/g) || []).length, 3);
  T('watch: sold/asking labels', /ps-kind asking">asking/.test(w) && /ps-kind sold">sold/.test(w), true);
  T('watch: "See all 4 sources"', /See all 4 sources/.test(w), true);
  T('watch: links go to result pages, new tab', /href="https:\/\/www\.chrono24\.com\/a--id5\.htm" target="_blank" rel="noopener"/.test(w), true);
  T('watch: checked date', /checked 2026-12-22/.test(w), true);
  const none = S.priceSourceHtml({ engine: 'precise', price_basis: 'none', market: { status: 'none', sources: [], search_links: links, checked_at: '2026-12-22T11:00:00Z' } });
  T('watch fallback: honest + Chrono24 and eBay sold searches', /No live prices found/.test(none) && /chrono24\.com\/search/.test(none) && /LH_Sold=1/.test(none) && />eBay sold</.test(none), true);
  T('other engines: no source block', S.priceSourceHtml({ engine: 'gemini', price_basis: 'sold_listings' }), '');
  T('deal label names the basis', [S.priceSourceLabel({ price_basis: 'market_sold', market: { n: 3 } }), S.priceSourceLabel({ price_basis: 'catalogue', grade_prices: { grade: 'vf' } })], ['3 sold results found on the web (median)', 'Numista catalogue guide, grade VF']);
  const full = S.sourcesListHtml({ market: mkt, sources: [] });
  T('full list: every source + search links', (full.match(/<li>/g) || []).length === 4 && /Search it yourself/.test(full), true);
  const esc1 = S.priceSourceHtml({ engine: 'precise', price_basis: 'market_sold', market: { ...mkt, sources: [{ ...items[0], site: '<img src=x onerror=1>' }] } });
  T('source text is escaped', /<img src=x/.test(esc1), false);
} catch (e) {
  fail('market check crashed: ' + (e.stack || e.message));
}

// ---- camera release (v2.3.1): stream tracks are stopped after capture / on hide ----
try {
  const T = (name, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? ok(`camera: ${name}`) : fail(`camera: ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`));
  let stopped = 0, opened = 0;
  const mkTrack = () => ({ stop() { stopped++; }, onended: null, getCapabilities: () => ({}), applyConstraints: async () => {} });
  const fakeMedia = { getUserMedia: async () => { opened++; const t = mkTrack(); return { getTracks: () => [t], getVideoTracks: () => [t] }; }, enumerateDevices: async () => [] };
  const g = globalThis;
  const saved = { nav: Object.getOwnPropertyDescriptor(g, 'navigator'), doc: g.document, win: g.window };
  Object.defineProperty(g, 'navigator', { value: { mediaDevices: fakeMedia }, configurable: true });
  g.isSecureContext = true;
  const listeners = {};
  g.addEventListener = (n, f) => { listeners[n] = f; };
  g.removeEventListener = (n) => { delete listeners[n]; };
  g.document = { addEventListener() {}, removeEventListener() {}, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {}, prepend() {} }) };
  const mkVideo = () => ({ parentElement: null, readyState: 4, videoWidth: 640, videoHeight: 480, srcObject: 'x', paused: false, classList: { toggle() {} }, setAttribute() {}, play: async () => {}, pause() {}, addEventListener() {}, removeEventListener() {} });
  const { startCamera } = await import(pathToFileURL(join(ROOT, 'src/ui/camera.js')).href);
  // 1. stop() releases every track and clears srcObject
  let v = mkVideo(); let h = await startCamera(v);
  h.stop();
  T('stop() stops the track', stopped, 1);
  T('stop() clears video.srcObject', v.srcObject, null);
  h.stop(); T('stop() is idempotent', stopped, 1);
  // 2. pagehide releases the camera
  v = mkVideo(); stopped = 0; h = await startCamera(v);
  listeners.pagehide?.();
  T('pagehide stops the track', stopped, 1);
  // 3. a new start after a stop opens a fresh stream
  opened = 0; v = mkVideo(); h = await startCamera(v); h.stop();
  T('restart after stop re-opens the stream', opened, 1);
  if (saved.nav) Object.defineProperty(g, 'navigator', saved.nav); else delete g.navigator;
  g.document = saved.doc; if (saved.doc === undefined) delete g.document;
  delete g.addEventListener; delete g.removeEventListener; delete g.isSecureContext;
  // static: main.js must stop the camera at every hand-off point
  const main = readFileSync(join(ROOT, 'src/main.js'), 'utf8');
  const has = (name, re) => (re.test(main) ? ok(`camera: ${name}`) : fail(`camera: main.js is missing: ${name}`));
  has('mnScan stops the camera after capture', /async function mnScan\(blobs[\s\S]{0,500}?mnStopCamera\(\)/);
  has('mnScanTray stops the camera after capture', /async function mnScanTray\([\s\S]{0,400}?mnStopCamera\(\)/);
  has('still view stops the camera', /function mnShowStill[\s\S]{0,900}?mnStopCamera\(\)/);
  has('hidden stops the camera', /visibilitychange[\s\S]{0,80}document\.hidden\) mnStopCamera\(\)/);
  has('pagehide stops the camera', /addEventListener\('pagehide', mnStopCamera\)/);
  has('non-scan routes stop the camera', /r !== 'camera' && r !== 'tray'\) mnStopCamera\(\)/);
  has('file pickers stop the camera', /\['galIn', 'capIn'\][\s\S]{0,120}mnStopCamera/);
  has('late start is cancelled', /gen !== mn\.camGen/);
} catch (e) {
  fail('camera check crashed: ' + (e.stack || e.message));
}

console.log(oks.map((m) => '  ok   ' + m).join('\n'));
if (fails.length) {
  console.error(fails.map((m) => '  FAIL ' + m).join('\n'));
  console.error(`check: ${fails.length} failure(s)`);
  process.exit(1);
}
console.log(`check: all ${oks.length} passed`);
