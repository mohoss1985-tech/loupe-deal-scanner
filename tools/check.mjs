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
  // ---- v2.6 price rules. Fixtures are short made-up texts in the shape of real result pages.
  const now = Date.parse('2026-12-22T12:00:00Z');
  const fx = { source: 'test', date: '2026-12-22', rates: { EUR: 1, USD: 0.9, GBP: 1.2, BRL: 0.15 } };
  const run = (res, p) => { const L = M.marketListings(M.mergeResults([res]), p, now); return { ...M.summarizeMarket(L.used, fx, L.rejected), used: L.used, rej: L.rejected }; };
  T('search text carries caliber and era', M.marketSearchQuery({ brand: 'Seiko', model: 'Seiko 5 Automatic', caliber: 'cal. 7009A', era: '1980s' }), 'Seiko 5 Automatic cal. 7009A 1980s');
  T('identity: reference, caliber, model, maker only', [{ brand: 'Omega', ref: '165.002' }, { brand: 'Seiko', model: '5 Automatic', caliber: '7009' }, { brand: 'Ruhla', model: 'Eurochron' }, { brand: 'Omega', name: 'Omega watch' }].map((p) => M.marketIdentity(p).basis), ['reference', 'caliber', 'model', '']);
  T('a country in the read name is not a model word', [M.marketQuery({ brand: 'Ruhla', name: 'Ruhla Eurochron watch, Germany' }), M.marketIdentity({ brand: 'Ruhla', name: 'Ruhla Eurochron watch, Germany' }).model], ['Ruhla Eurochron', ['eurochron']]);
  // Regression 1: live scan 2026-12-22, Seiko 5 Automatic cal. 7009, 1980s: modern watches, shipping and coupons were counted
  const SEIKO = { kind: 'watch', brand: 'Seiko', model: '5 Automatic', caliber: '7009', era: '1980s' };
  const seikoRes = [
    { title: 'Seiko 5 Automatic 7009 for $160 - Chrono24', url: 'https://www.chrono24.com/seiko/x--id111.htm', text: 'Seiko 5 Automatic cal 7009 from 1982. Price $160 + $39 shipping to Germany' },
    { title: 'Seiko 5 Sports SNK385', url: 'https://shop.example/products/snk385', text: 'Seiko 5 Automatic SNK385K1, caliber 7S26. Price $125. Save $15 with coupon' },
    { title: 'Seiko 5 Automatic SNKL23', url: 'https://shop.example/products/snkl23', text: 'Seiko 5 Automatic SNKL23, new. R$ 161,00 em 3x R$ 55,00' },
    { title: 'Seiko 5 Automatic 7009 | eBay', url: 'https://www.ebay.de/b/seiko-7009/1', text: 'Seiko 5 Automatic 7009-3130 Day Date EUR 125,00 EUR 9,00 Versand Seiko 5 Automatic 7S26-02V0 EUR 109,00 EUR 5,49 Versand Zifferblatt Seiko 5 7009 EUR 33,53 EUR 4,00 Versand Vintage Seiko 5 Automatic 7009-876A gold EUR 140,00 Kostenloser Versand Seiko 5 Automatic 7009 blau EUR 87,810 Gebote Seiko 5 Automatic 7009-8028 1981 EUR 110,00' },
    { title: 'Vintage Seiko 5 7009', url: 'https://www.kleinanzeigen.de/s-anzeige/seiko/9', text: 'Seiko 5 Automatic Kaliber 7009, 1980er. Preis 100 € VB' },
  ];
  const sk = run(seikoRes, SEIKO);
  T('Seiko 7009: only 7009 watches count', sk.used.map((x) => x.price).sort((a, b) => a - b), [100, 110, 125, 140, 160]);
  T('Seiko 7009: SNK models, shipping, coupon, instalment, dial and open bid are out', [15, 39, 125.5, 161, 55, 109, 33.53, 87.81].some((x) => sk.used.some((u) => u.price === x)), false);
  T('Seiko 7009: five listings give an asking range', [sk.status, sk.basis, sk.n, sk.low, sk.mid, sk.high], ['ok', 'asking', 5, 110, 125, 140]);
  T('Seiko 7009: one price per listing page', sk.used.filter((x) => x.url.includes('id111')).length, 1);
  T('reasons are counted', sk.rejected_reasons.shipping >= 3 && sk.rejected_reasons.open_bid === 1, true);
  const sk4 = run(seikoRes.slice(0, 4), SEIKO);
  T('four listings: shown one by one, no range', [sk4.status, sk4.basis, sk4.n, sk4.low, sk4.mid, sk4.sources.length], ['few', 'none', 0, null, null, 4]);
  // Regression 2: live scan 2026-12-22, Omega Seamaster 165.002 cal. 552, 1960s: watch years as sale dates, another model's page
  const OMEGA = { kind: 'watch', brand: 'Omega', model: 'Seamaster', ref: '165.002', caliber: '552', era: '1960s' };
  const lots = 'Omega Seamaster 165.002 circa 1965 Estimate: $500—700 [...] Recent results OmegaSeamaster 165.002 Sold 515USD Auction House One • UK May 21 - May 21, 2026 Beat EST by 92% OmegaSeamaster 165.002 Sold 866USD Auction House Two • US May 18 - May 22, 2026';
  const omegaRes = [
    { title: 'Omega Seamaster 165.002 1965 | Lot 94', url: 'https://everywatch.com/omega/seamaster/165002/watch-1', text: lots },
    { title: 'Seamaster Companion 300 Military', url: 'https://everywatch.com/omega/seamaster-companion-300-military/watch-2', text: 'Omega Seamaster 300 1998 Sold 4,900USD Auction House Three • UK May 2, 2026' },
  ];
  const om = run(omegaRes, OMEGA);
  T('Omega: two lots never make a sold range', [om.status, om.basis, om.n, om.mid], ['few', 'none', 0, null]);
  T('Omega: lots with house and sale date', om.sources.map((x) => [x.price, x.kind, x.date, x.title]), [[866, 'sold', '2026-05-22', 'Sold at House Two'], [515, 'sold', '2026-05-21', 'Sold at House One']]);
  T('Omega: another Seamaster and the estimate are out', [4900, 500, 700].some((x) => om.used.some((u) => u.price === x)), false);
  const om3 = run([{ ...omegaRes[0], text: lots + ' OmegaSeamaster 165.002 Sold 646USD Auction House Four • UK Apr 29 - Apr 29, 2026' }], OMEGA);
  T('Omega: three dated lots give a sold range', [om3.status, om3.basis, om3.n, om3.low, om3.mid, om3.high], ['ok', 'sold', 3, 522, 581, 680]);
  T('the same lot on two pages counts once', run([omegaRes[0], { ...omegaRes[0], url: 'https://everywatch.com/other' }], OMEGA).found, 2);
  T('undated sale: shown, not counted', run([{ title: 'x', url: 'https://a.example/list', text: 'Omega Seamaster 165.002 sold for $500 Omega Seamaster 165.002 steel sold for $600 Omega Seamaster 165.002 gold sold for $700' }], OMEGA).status, 'few');
  T('sale date: full date yes, watch year no', [M.saleDate('Sold 21.05.2026', now), M.saleDate('from 1965', now), M.saleDate('made 1998', now), M.saleDate('May 2026', now), M.saleDate('Mar 3, 2031', now)], ['2026-05-21', '', '', '2026-05', '']);
  T('other caliber, era, clock, part', [['Omega Seamaster cal. 1012', { brand: 'Omega', model: 'Seamaster', caliber: '552' }], ['Ruhla Eurochron 2012', { brand: 'Ruhla', model: 'Eurochron', era: '1980s' }], ['Ruhla Eurochron Wecker', { brand: 'Ruhla', model: 'Eurochron' }], ['Omega Seamaster 552 parts', { brand: 'Omega', caliber: '552' }]].map(([t, p]) => M.matchListing(t, M.marketIdentity(p)).reason), ['other_caliber', 'other_era', 'other_item', 'part']);
  T('same caliber, other reference: similar, never counted', M.matchListing('Omega Seamaster 14774 cal. 552', M.marketIdentity(OMEGA)).match, 'similar');
  T('prices far apart: no range', run([{ title: 'x', url: 'https://a.example/l', text: [40, 41, 42, 100, 160, 165, 168].map((x, i) => `Ruhla Eurochron n${i} type${i} ${x} EUR`).join(' ') }], { brand: 'Ruhla', model: 'Eurochron' }).low, null);
  T('summary: nothing -> none', [M.summarizeMarket([], fx).status, M.summarizeMarket([], fx).mid], ['none', null]);
  T('basis label', M.marketBasisLabel('sold', 4), '4 sold results');
  T('used and left out are shown', S.marketCountText({ n: 5, rejected_reasons: { shipping: 9, other_model: 3, part: 1 } }), '5 used, 4 left out (other watches, parts)');
  const fewHtml = S.priceSourceHtml({ engine: 'precise', price_basis: 'none', market: { ...om, message: 'Only 2 matching prices found, too few for a range.', search_links: links, checked_at: '2026-12-22T11:00:00Z' } });
  T('few: listings with links, no range', (fewHtml.match(/<li>/g) || []).length === 2 && /2 matching prices, no range/.test(fewHtml) && /too few for a range/.test(fewHtml), true);
  const items = [{ title: 'Ruhla eurochron', site: 'Chrono24', url: 'https://www.chrono24.com/a--id5.htm', price: 154, currency: 'USD', kind: 'asking' }, { title: 'Ruhla Eurochron', site: 'Catawiki', url: 'https://www.catawiki.com/en/l/1', price: 120, currency: 'EUR', kind: 'sold', date: '2026-10' }];
  // rendering: coin (Numista type page), face value, watch top 3 + "see all", watch fallback with search links
  const cat = { title: '20 Euro Cents (1st map)', issuer: 'Germany', url: 'https://en.numista.com/catalogue/pieces109.html', checked_at: '2026-12-22T10:00:00Z', grade: 'vf' };
  const coin = S.priceSourceHtml({ engine: 'precise', price_basis: 'catalogue', catalogue: cat, grade_prices: { grade: 'vf' } });
  T('coin: Numista type page link, new tab', /href="https:\/\/en\.numista\.com\/catalogue\/pieces109\.html" target="_blank" rel="noopener"/.test(coin), true);
  T('coin: says catalogue guide + checked date', /Catalogue guide/.test(coin) && /checked 22 Dec 2026/i.test(coin), true);
  const face = S.priceSourceHtml({ engine: 'precise', price_basis: 'face_value', catalogue: cat });
  T('face value: legal tender + Numista link', /Face value \(legal tender\)/.test(face) && /pieces109\.html/.test(face), true);
  const mkt = { status: 'ok', n: 4, basis: 'asking', basis_label: M.marketBasisLabel('asking', 4), sources: [...items, { ...items[1], url: 'https://www.ebay.com/itm/9', site: 'eBay' }, { ...items[1], url: 'https://www.ebay.com/itm/10', site: 'eBay' }], search_links: links, checked_at: '2026-12-22T11:00:00Z', fx_note: 'Converted USD to EUR.' };
  const w = S.priceSourceHtml({ engine: 'precise', price_basis: 'market_asking', market: mkt });
  T('watch: top 3 source links only', (w.match(/<li>/g) || []).length, 3);
  T('watch: sold/asking labels', /ps-kind asking">asking/.test(w) && /ps-kind sold">sold/.test(w), true);
  T('watch: "See all 4 sources"', /See all 4 sources/.test(w), true);
  T('watch: links go to result pages, new tab', /href="https:\/\/www\.chrono24\.com\/a--id5\.htm" target="_blank" rel="noopener"/.test(w), true);
  T('watch: checked date', /checked 22 Dec 2026/i.test(w), true);
  const none = S.priceSourceHtml({ engine: 'precise', price_basis: 'none', market: { status: 'none', sources: [], search_links: links, checked_at: '2026-12-22T11:00:00Z' } });
  T('watch fallback: honest + Chrono24 and eBay sold searches', /No live prices found/.test(none) && /chrono24\.com\/search/.test(none) && /LH_Sold=1/.test(none) && />eBay sold</.test(none), true);
  T('other engines: no source block', S.priceSourceHtml({ engine: 'gemini', price_basis: 'sold_listings' }), '');
  T('deal label names the basis', [S.priceSourceLabel({ price_basis: 'market_sold', market: { n: 3 } }), S.priceSourceLabel({ price_basis: 'catalogue', grade_prices: { grade: 'vf' } })], ['3 dated sales found on the web (median)', 'Numista catalogue guide, grade VF']);
  const full = S.sourcesListHtml({ market: mkt, sources: [] });
  T('full list: every source + search links', (full.match(/<li>/g) || []).length === 4 && /Search it yourself/.test(full), true);
  const esc1 = S.priceSourceHtml({ engine: 'precise', price_basis: 'market_sold', market: { ...mkt, sources: [{ ...items[0], site: '<img src=x onerror=1>' }] } });
  T('source text is escaped', /<img src=x/.test(esc1), false);
} catch (e) {
  fail('market check crashed: ' + (e.stack || e.message));
}

// ---- v2.6 coins: metal value, mint letter; watch reference data; monthly allowances ----
try {
  const N = await import(pathToFileURL(join(ROOT, 'src/lib/numis.js')).href);
  const R = await import(pathToFileURL(join(ROOT, 'src/lib/watchref.js')).href);
  const S = await import(pathToFileURL(join(ROOT, 'src/ui/sheet.js')).href);
  const W = (await import(pathToFileURL(join(ROOT, 'worker/src/index.js')).href)).default;
  const T = (name, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? ok(`v2.6: ${name}`) : fail(`v2.6: ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`));
  T('fine silver of 5 Francs 1960', N.metalContent('Silver (.835)', 12), { metal: 'silver', symbol: 'XAG', fineness: 0.835, fine_grams: 10.02 });
  T('gold, and silver with copper', [N.metalContent('Gold (.900)', 6.45)?.fine_grams, N.metalContent('Silver (.625) (Copper .375)', 11.2)?.fine_grams], [5.805, 7]);
  T('no metal value for plated, Nordic gold, bimetal, unknown fineness', ['Silver plated copper', 'Nordic gold', 'Bimetallic: silver (.900) center in gold ring', 'Silver', 'Copper-nickel'].map((c) => N.metalContent(c, 10)), [null, null, null, null, null]);
  T('one ounce at 40 USD, 0.9 EUR per USD', N.metalValue(31.1034768, 40, 0.9), 36);
  const iss = [{ id: 1, year: 1951, mint_letter: 'D', mintage: 20 }, { id: 2, year: 1951, mint_letter: 'F', mintage: 24 }, { id: 3, year: 1951, mint_letter: 'J', mintage: 21 }, { id: 4, year: 1951, mint_letter: 'J', set: true }];
  T('mint letter read -> that issue', (({ issue, mint_status }) => [issue.id, mint_status])(N.pickIssue(iss, '1951', 'j')), [3, 'read']);
  T('mint letter not read -> flagged, largest mintage', (({ issue, mint_status, mints }) => [issue.id, mint_status, mints])(N.pickIssue(iss, '1951')), [2, 'unread', ['D', 'F', 'J']]);
  const cat = { title: '5 Deutsche Mark', issuer: 'Germany', url: 'https://en.numista.com/x', weight: 11.2, size: 29, demonetized: true, demonetized_on: '1975-08-01', mint_status: 'unread', mints: ['D', 'F'], issue: { year: 1951, mint_letter: 'F', mintage: 24000000 } };
  T('unread mint: no mintage claimed', /24,000,000/.test(S.preciseHtml({ engine: 'precise', catalogue: cat })), false);
  T('coin facts: weight, size, end of legal tender', ['11.2 g', '29 mm', 'ended 1 Aug 1975'].every((x) => S.coinFactsHtml(cat).includes(x)), true);
  const melt = { value: 12.53, currency: 'EUR', metal: 'silver', fineness: 0.835, fine_grams: 10.02, weight: 12, spot: { usd_oz: 41.58, at: '2026-12-22T10:00:00Z' }, fx: { source: 'ECB' }, source: { name: 'gold-api.com', url: 'https://api.gold-api.com/price/XAG' } };
  const mh = S.meltHtml({ value_mid: 11.96, currency: 'EUR', melt });
  T('metal value: sum, source link and day', ['12.53', 'Higher than the catalogue', 'https://api.gold-api.com/price/XAG', '22 Dec 2026'].every((x) => mh.includes(x)), true);
  // every fact in the dataset has a page behind it
  const known = (s) => /^https:\/\//.test(R.wrSource(s).url) && !!R.wrSource(s).name;
  const lines = R.WATCH_BRANDS.flatMap((b) => [...(b.facts || []), ...(b.date || []), ...(b.flags || [])].map((x) => x[1]).concat((b.lines || []).map((l) => l[3])));
  T('every maker fact has a source page', lines.length > 50 && lines.every((s) => R.WATCH_SOURCES[s] && known(s)), true);
  T('every movement and reference has a source page', [...R.WATCH_CALIBERS, ...R.WATCH_REFS].every((c) => known(c.src)), true);
  T('every source names its licence', Object.values(R.WATCH_SOURCES).every((s) => s.licence), true);
  T('no prices in the dataset', /€|\$\d|\bEUR\b|\bUSD\b/.test(JSON.stringify([R.WATCH_BRANDS, R.WATCH_CALIBERS, R.WATCH_REFS])), false);
  T('no duplicate movements', new Set(R.WATCH_CALIBERS.map((c) => c.maker + c.caliber)).size, R.WATCH_CALIBERS.length);
  const ref = (p) => { const r = R.watchReference(p); return r && [r.brand?.name || null, r.caliber?.caliber || null, r.reference?.ref || null, r.conflicts.length]; };
  T('match: caliber letter, reference number, alias, movement maker', [ref({ brand: 'Seiko', caliber: '7009A', era: '1980s' }), ref({ brand: 'SEIKO', ref: '6119-8083' }), ref({ brand: 'Omega', ref: 'ST 165.0002', caliber: 'cal. 552', era: '1960s' }), ref({ brand: 'UMF Ruhla' }), ref({ brand: 'Dugena', caliber: 'AS 1580' })],
    [['Seiko', '7009', null, 0], ['Seiko', '6119', null, 0], ['Omega', '552', '165.002', 0], ['Ruhla', null, null, 0], [null, '1580', null, 0]]);
  T('no match: a bare number of another maker, an unknown maker', [ref({ brand: 'Seiko', caliber: '7750' }), ref({ brand: 'Nobody', caliber: '7750' })], [['Seiko', null, null, 0], null]);
  T('era conflict is reported', R.watchReference({ brand: 'Seiko', model: '5', caliber: '7009', era: '1960s' }).conflicts[0].text, 'The era read is 1960s, but caliber 7009 was made about 1977 to 1996.');
  T('reference block: links, escaped', (() => { const h = S.watchRefHtml({ category: 'watch', maker_or_issuer: 'Vostok', name: '<b>x', clues: { era: '<img>' } }); return /third parties/.test(h) && /wikipedia\.org/.test(h) && !/<img/.test(h); })(), true);
  T('no block for coins', S.watchRefHtml({ category: 'coin', maker_or_issuer: 'Omega' }), '');
  // allowances: an empty month blocks new calls, says when it starts again, and never reaches the paid-for API
  const real = globalThis.fetch; let calls = 0;
  globalThis.fetch = async (u) => { if (/numista|tavily/.test(String(u))) calls++; return new Response('{"rates":{"USD":1.07},"date":"2026-12-22"}'); };
  try {
    const kv = (o) => ({ get: async (k) => { for (const [p, v] of Object.entries(o)) if (k.startsWith(p)) return v; return null; }, put: async (k, v) => { o[k] = JSON.parse(v); } });
    const call = async (path, env) => { const r = await W.fetch(new Request('https://l.test' + path), env, { waitUntil() {} }); return { status: r.status, ...(await r.json()) }; };
    const c = await call('/prices?type=1&year=1960', { NUMISTA_API_KEY: 'x', CACHE: kv({ 'quota:numista': { n: 1900 } }) });
    T('Numista month used up', [c.status, c.error, /starts again on 20\d\d-\d\d-01/.test(c.message)], [429, 'catalogue_quota', true]);
    const m = await call('/market?kind=watch&brand=Ruhla&model=Eurochron', { TAVILY_API_KEY: 'x', CACHE: kv({ 'quota:tavily': { n: 950 } }) });
    T('web search month used up: links stay', [m.status, m.reason, m.search_links.length], ['none', 'quota', 3]);
    T('blocked calls never leave the Worker', calls, 0);
    const store = {}; const envOk = { TAVILY_API_KEY: 'x', CACHE: kv(store) };
    await call('/market?kind=watch&brand=Ruhla&model=Eurochron', envOk); await new Promise((r) => setTimeout(r, 20));
    T('two searches are counted', Object.entries(store).find(([k]) => k.startsWith('quota:tavily'))?.[1].n, 2);
    const v = await call('/market?kind=watch&brand=Omega&name=Omega%20watch', envOk);
    T('a maker alone is not searched', [v.reason, calls], ['not_specific', 2]);
  } finally { globalThis.fetch = real; }
} catch (e) {
  fail('v2.6 check crashed: ' + (e.stack || e.message));
}

// ---- v2.7: several pieces in one photo ----
try {
  const imp = (f) => import(pathToFileURL(join(ROOT, f)).href);
  const M = await imp('src/lib/multi.js'), N = await imp('src/lib/numis.js'), S = await imp('src/lib/schema.js'), Pr = await imp('src/lib/prompts.js');
  const E = await imp('src/engine/precise.js'), D = await imp('src/engine/demo.js'), { default: W } = await imp('worker/src/index.js');
  const T = (name, got, want) => (JSON.stringify(got) === JSON.stringify(want) ? ok(`v2.7: ${name}`) : fail(`v2.7: ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`));
  // boxes
  const P = (kind, ...box_2d) => ({ kind, box_2d }), clean = (...l) => M.cleanPieces(l).pieces.map((x) => x.kind[0] + x.box_2d.join());
  T('a small coin is kept, a sliver and a broken box are not', clean(P('coin', 10, 10, 40, 35), P('coin', 5, 5, 6, 500), P('coin', 1, 2, 3)), ['c10,10,40,35']);
  T('same piece twice = one box', clean(P('coin', 100, 100, 300, 300), P('coin', 105, 95, 305, 298)).length, 1);
  T('two coins overlapping by half = two', clean(P('coin', 100, 100, 300, 300), P('coin', 100, 200, 300, 400)).length, 2);
  T('a coin on a banknote = two', clean(P('banknote', 100, 100, 500, 900), P('coin', 200, 600, 400, 700)).length, 2);
  T('the dial of a boxed watch is dropped', clean(P('watch', 0, 100, 900, 400), P('watch', 300, 120, 600, 380)), ['w0,100,900,400']);
  T('a box around the group is dropped', clean(P('coin', 0, 0, 500, 500), P('coin', 0, 0, 240, 240), P('coin', 250, 0, 490, 240), P('coin', 0, 250, 240, 490)).length, 3);
  T('reading order with uneven rows', clean(P('coin', 520, 100, 620, 200), P('coin', 130, 600, 230, 700), P('coin', 100, 100, 200, 200)), ['c100,100,200,200', 'c130,600,230,700', 'c520,100,620,200']);
  const grid = Array.from({ length: 25 }, (_, i) => P('coin', 20 + 190 * Math.floor(i / 5), 20 + 190 * (i % 5), 120 + 190 * Math.floor(i / 5), 120 + 190 * (i % 5)));
  T('25 pieces: 20 processed, 5 more', [M.cleanPieces(grid).pieces.length, M.cleanPieces(grid).more], [20, 5]);
  // values: only with a source
  const val = { value_low: 1, value_mid: 2, value_high: 3, currency: 'EUR' }, src = { url: 'https://en.numista.com/x', checked_at: 'd' };
  T('model estimate is no value', [M.itemValue({ ...val, price_basis: 'model_estimate' }), M.itemValue({ ...val, price_basis: 'sold_listings' }), M.itemValue({ ...val, price_basis: 'market_sold', market: { sources: [] } }), M.itemValue({ ...val, value_mid: null, price_basis: 'catalogue', catalogue: src })], [null, null, null, null]);
  T('catalogue value carries source and day', M.itemValue({ ...val, price_basis: 'catalogue', catalogue: src }), { low: 1, mid: 2, high: 3, currency: 'EUR', basis: 'catalogue', source: { name: 'Numista', url: src.url }, checked_at: 'd' });
  const tr = S.normalizeTray({ items: [{ guess: 'a', est_low: 5, est_high: 9, score: 0.9, box_2d: [0, 0, 400, 400] }] });
  T('tray: guessed prices, score and best are dropped', [tr.items[0].est_low, tr.items[0].est_high, tr.items[0].score, tr.items[0].best], [null, null, null, false]);
  T('prompts ask for no price', /est_low|resale range|score 0-1/.test(Pr.trayPrompt({}) + Pr.autoPrompt({})), false);
  // euro coins as a ruler: real readings of tools/fixtures/multi/euro-coins-17.jpg
  const euro = (v, seen, size, y, x, more = {}) => ({ size, box_2d: [y, x, y + 100, x + 100], clues: { category: 'coin', face_currency: 'EUR', face_value: v, denomination_visible: seen, metal: 'nordic_gold', edge: 'spanish_flower', notches: 7, ...more } });
  const coins = [euro(0.1, true, 188, 300, 480), euro(0.1, true, 193, 400, 360), euro(0.2, true, 215, 350, 590), euro(0.2, false, 174, 160, 430), euro(0.2, false, 200, 160, 560)];
  M.sizeHints(coins);
  T('a 10 cent read as a 20: outline dropped; a true 20 stays', coins.slice(3).map((x) => x.clues.edge), ['unknown', 'spanish_flower']);
  const lone = [euro(0.1, true, 188, 300, 480), euro(0.2, false, 100, 160, 430)]; M.sizeHints(lone);
  T('one neighbour is no ruler', [lone[1].clues.edge, lone[1].clues.size_mm], ['spanish_flower', undefined]);
  // catalogue words
  T('"1 dollar" is not a 1/200 dollar', N.candidateScore({ title: '½ Cent "1⁄200 Dollar Liberty Cap"', issuer: { name: 'United States' } }, { q: '1 dollar', country: 'United States' }) < 0.7, true);
  T('design words', [E.prDesignQuery({ face_currency: 'USD', face_value: 0.5, denomination: '50 cents' }, 'Kennedy'), E.prDesignQuery({ face_currency: 'USD', face_value: 1 }, 'Walking Liberty'), E.prDesignQuery({ denomination: '5 francs' }, 'Semeuse')], ['half dollar Kennedy', '1 dollar silver eagle', '5 francs Semeuse']);

  // the engine against a scripted Worker
  const g = globalThis, saved = { fetch: g.fetch, Image: g.Image, document: g.document, FileReader: g.FileReader, c: URL.createObjectURL, r: URL.revokeObjectURL };
  g.Image = class { set src(_) { this.naturalWidth = this.width = 2000; this.naturalHeight = this.height = 2000; queueMicrotask(() => this.onload()); } };
  g.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob(cb) { cb(new Blob(['x'.repeat(200)], { type: 'image/jpeg' })); } }) };
  g.FileReader = class { readAsDataURL() { this.result = 'data:,' + 'A'.repeat(200); queueMicrotask(() => this.onload()); } };
  URL.createObjectURL = () => 'x'; URL.revokeObjectURL = () => {};
  try {
    const photo = new Blob(['p'], { type: 'image/jpeg' });
    const coin = (o = {}) => ({ is_item: true, readable: true, category: 'coin', name: '5 francs, France, 1960', country: 'France', denomination: '5 francs', denomination_visible: true, face_value: 5, face_currency: '', year: '1960', year_confidence: 0.95, date_box: [800, 400, 900, 600], metal: 'silver', edge: 'milled', notches: 0, search_query: '5 francs', numista_grade: 'vf', checks: [], confidence: 'high', ...o });
    const watch = (m, o = {}) => ({ is_item: true, readable: true, category: 'watch', name: `Seiko ${m}`, issuer_or_maker: 'Seiko', model: m, checks: [], confidence: 'high', ...o });
    const cell = (i) => [20 + 190 * Math.floor(i / 5), 20 + 190 * (i % 5), 170 + 190 * Math.floor(i / 5), 170 + 190 * (i % 5)];
    /** things: clues per piece. o: overrides per path -> answer | [status, body]. Returns calls and the engine. */
    const world = (things, o = {}) => {
      const calls = []; let next = 0;
      const std = {
        auto: () => ({ pieces: things.map((c, i) => ({ kind: c.category, box_2d: cell(i) })), count: things.length, clues: things.length === 1 ? { ...things[0] } : null }),
        crops: (b) => ({ crops: b.images.map((_, i) => { const c = things[next++]; return c && { n: i + 1, ...c }; }).filter(Boolean) }),
        dates: (b) => ({ reads: b.images.map((_, i) => ({ n: i + 1, year: '1960', year_confidence: 0.95 })) }),
        read: () => ({ read: { year: '1960', year_confidence: 0.95, date_box: [1, 1, 100, 100] } }), date: () => ({ read: { year: '1960', year_confidence: 0.95 } }),
        '/candidates': (q) => ({ exact: true, candidates: [{ id: 679, title: '5 Francs', issuer: 'France', min_year: 1959, max_year: 1969, score: 0.95, fits: true, y: q.get('year') }] }),
        '/prices': () => ({ type: { id: 679, title: '5 Francs', issuer: 'France', url: 'https://en.numista.com/catalogue/pieces679.html' }, issue: { year: 1960 }, prices: [{ grade: 'vf', price: 11.96 }], currency: 'EUR', source: { url: 'https://en.numista.com/catalogue/pieces679.html' }, checked_at: '2026-12-23' }),
        '/comps': () => [501, { error: 'not_configured' }],
        '/market': (q) => (q.get('peek') ? { status: 'not_cached' } : { status: 'ok', basis: 'sold', n: 4, low: 80, mid: 100, high: 120, currency: 'EUR', sources: [{ site: 'EveryWatch', url: 'https://everywatch.com/1', price: 100, currency: 'EUR', kind: 'sold', used: true }], checked_at: 'd' }),
      };
      g.fetch = async (u, init) => {
        if (init?.signal?.aborted) throw Object.assign(new Error(), { name: 'AbortError' });
        const url = new URL(String(u)), body = init?.body ? JSON.parse(init.body) : null, key = body ? body.mode || 'identify' : url.pathname;
        calls.push(key + (url.searchParams.get('peek') ? '?peek' : ''));
        const f = o[key] || std[key], a = f(body || url.searchParams, calls.filter((x) => x === key).length);
        const [st, j] = Array.isArray(a) ? a : [200, a];
        return new Response(JSON.stringify(j), { status: st });
      };
      const count = (k) => calls.filter((x) => x === k).length;
      return { calls, count, eng: E.createPreciseEngine({ currency: 'EUR' }) };
    };
    const st = (r) => r.items.map((x) => x.status).join(' '), tally = (r) => r.items.map((x) => x.status).sort().join(' '); // calls run side by side: which item gets which answer may vary
    const busy = () => [429, { error: 'rate_limited', message: 'wait' }];

    // one piece: no wasted call
    let w = world([coin()]);
    let r = await w.eng.scanAuto(photo, { onItems: () => fail('v2.7: onItems called for one piece') });
    const a1 = await w.eng.appraise([photo], { seed: r.items[0].seed });
    T('one piece: single, and appraise reuses the reading', [r.mode, r.items.length, a1.name, a1.value_mid, w.count('auto'), w.count('identify'), w.count('read'), w.count('date')], ['single', 1, '5 Francs, France, 1960', 11.96, 1, 0, 1, 1]);
    // six of the same coin
    w = world(Array(6).fill(coin())); const seen = [];
    r = await w.eng.scanAuto(photo, { onItems: (l) => seen.push(l) });
    T('six identical coins: read in 2 calls, dated in 1, one lookup', [r.mode, st(r), w.count('crops'), w.count('dates'), w.count('/candidates'), w.count('/prices'), w.count('/comps') <= 3], ['multi', 'done done done done done done', 2, 1, 1, 1, true]);
    T('first update is the boxes, labels 1 to 6', [seen[0].map((x) => x.status + x.label).join(' '), seen[0] !== seen[1]], ['found1 found2 found3 found4 found5 found6', true]);
    T('value with source and day, same group', [r.items[0].value.mid, r.items[0].value.source, r.items[0].value.checked_at, new Set(r.items.map((x) => x.group)).size], [11.96, { name: 'Numista', url: 'https://en.numista.com/catalogue/pieces679.html' }, '2026-12-23', 1]);
    T('a crop per item, and an analysis the sheet can open', [r.items.every((x) => x.crop instanceof Blob), r.items[0].analysis.price_basis, r.items[0].analysis.fields.year.status], [true, 'catalogue', 'read']);
    // 20 pieces stay under 10 AI calls a minute
    w = world(Array(20).fill(coin())); r = await w.eng.scanAuto(photo, {});
    T('20 pieces: 8 AI calls', [r.items.length, w.count('auto') + w.count('crops') + w.count('dates')], [20, 8]);
    // what is no piece goes away, the unreadable says so, a missing answer can be retried
    w = world([coin(), coin({ is_item: false }), coin({ readable: false, name: '' }), coin({ category: 'other' })]); r = await w.eng.scanAuto(photo, {});
    T('not a piece: removed, labels close up; unreadable asks for a closer photo', [r.items.map((x) => x.label + x.status), /closer photo/.test(r.items[1].message), r.items[1].value], [['1done', '2unsure', '3unsure'], true, null]);
    w = world([coin(), coin({ is_item: false })]); r = await w.eng.scanAuto(photo, {});
    T('only one real piece left -> single, read again on the full photo', [r.mode, r.items.length, r.items[0].seed], ['single', 1, undefined]);
    w = world([coin(), coin(), coin()], { crops: () => ({ crops: [{ n: 1, ...coin() }, { n: 3, ...coin() }] }) }); r = await w.eng.scanAuto(photo, {});
    T('a piece missing from the answer fails alone', st(r), 'done error done');
    // reading limit
    w = world(Array(10).fill(coin()), { crops: (b, n) => (n === 2 ? busy() : { crops: b.images.map((_, i) => ({ n: i + 1, ...coin() })) }) }); r = await w.eng.scanAuto(photo, {});
    T('reading limit: the rest waits, nothing fails', [new Set(r.items.map((x) => x.status)).has('error'), r.items.some((x) => x.status === 'done'), r.items.filter((x) => x.status === 'waiting').every((x) => x.wait === 'read' && /free reading limit/.test(x.message))], [false, true, true]);
    r = { items: await w.eng.scanItems(r.items, {}) };
    T('"read the rest": one more call finishes them', [st(r), w.count('crops')], [Array(10).fill('done').join(' '), 4]);
    // lookup limit and a failure on one item
    const five = Array.from({ length: 5 }, (_, i) => coin({ denomination: `${i + 1} francs`, search_query: `${i + 1} francs` }));
    w = world(five, { '/candidates': (q) => (q.get('q') === '2 francs' ? [502, { error: 'upstream', message: 'x' }] : { exact: true, candidates: [{ id: 1, title: 'T', issuer: 'France', fits: true }] }) }); r = await w.eng.scanAuto(photo, {});
    T('one failed lookup stays with its item', tally(r), 'done done done done error');
    w = world(five, { '/candidates': busy }); r = await w.eng.scanAuto(photo, {});
    T('lookup limit: all wait for a tap, few calls spent', [st(r), r.items[0].wait, w.count('/candidates') <= 3], [Array(5).fill('waiting').join(' '), 'price', true]);
    // never a near match, never a year nobody saw
    w = world([coin(), coin({ year: '1878', date_box: [] })], { '/candidates': (q) => (q.get('year') ? { exact: true, candidates: [{ id: 1, title: 'T', issuer: 'France', fits: true }] } : { exact: false, candidates: [{ id: 2, title: 'Near', issuer: 'France', score: 0.95, fits: true }] }) }); r = await w.eng.scanAuto(photo, {});
    T('no confirmed match = no value; a year without a place on the coin is no year', [r.items[1].status, r.items[1].value, /1878|Near/.test(r.items[1].name), /no readable date/.test(r.items[1].message)], ['unsure', null, false, true]);
    w = world([coin(), coin()], { dates: () => [502, { error: 'upstream' }], '/prices': (q) => ({ type: { id: 679, title: '5 Francs', issuer: 'France', url: 'https://en.numista.com/x' }, issue: { year: +q.get('year') }, prices: [{ grade: 'vf', price: q.get('year') === '1960' ? 12 : 90 }], currency: 'EUR' }) }); r = await w.eng.scanAuto(photo, {});
    T('date not checked close up: the year is asked, never stated', [r.items[0].status, r.items[0].value, /1960/.test(r.items[0].name), /could be 1960 or/.test(r.items[0].message)], ['unsure', null, false, true]);
    const fixed = await w.eng.scanItem(r.items[0], { year: '1960' });
    T('the year tapped settles it', [fixed.status, fixed.value?.mid, fixed.id === r.items[0].id], ['done', 12, true]);
    w = world([coin(), coin({ design: 'Kennedy', denomination: '50 cents', face_value: 0.5, face_currency: 'USD', year: '1964' })], { dates: () => ({ reads: [{ n: 1, year: '1960', year_confidence: 0.95 }, { n: 2, year: '1964', year_confidence: 0.85, year_alternatives: ['1954'] }] }),
      '/candidates': (q) => (q.get('design') && q.get('year') !== '1964' ? { exact: false, candidates: [{ id: 9, title: 'K', fits: false }] } : { exact: true, candidates: [{ id: 679, title: '½ Dollar', issuer: 'United States', fits: true }] }) }); r = await w.eng.scanAuto(photo, {});
    T('a year the design was never struck in is ruled out', [r.items[1].status, r.items[1].analysis.year_check, /1964/.test(r.items[1].name)], ['done', null, true]);
    // watches: two searches by themselves, the rest on a tap, the same watch once
    w = world([watch('Sportsmatic'), watch('Pogue'), watch('Pogue'), watch('Turtle'), watch('Lord Matic')]); r = await w.eng.scanAuto(photo, {});
    T('five watches: two searches, twins share one, two wait', [st(r), w.count('/market'), w.count('/market?peek'), r.items[3].wait, r.items[3].value], ['done done done waiting waiting', 2, 4, 'price', null]);
    const tapped = await w.eng.scanItem(r.items[3], {});
    T('a tap prices the waiting watch, no new reading', [tapped.status, tapped.value.mid, tapped.value.source.name, w.count('/market'), w.count('crops')], ['done', 100, 'EveryWatch', 3, 2]);
    w = world([watch('A1x'), watch('B2x')], { '/market': () => busy() }); r = await w.eng.scanAuto(photo, {});
    T('search limit: the watch waits', [st(r), /limit/.test(r.items[0].message)], ['waiting waiting', true]);
    // cancel, nothing found, too many, old Worker
    const ac = new AbortController(); w = world(Array(8).fill(coin()), { crops: (b) => { ac.abort(); return { crops: [] }; } });
    T('cancel stops the whole scan', await w.eng.scanAuto(photo, { signal: ac.signal }).then(() => 'ran', (e) => e.code), 'aborted');
    w = world([]); r = await w.eng.scanAuto(photo, {});
    T('nothing found: single without items, one call', [r.mode, r.items.length, w.calls.length], ['single', 0, 1]);
    w = world([], { auto: (b) => (b.focus ? { pieces: [0, 1, 2].map((i) => ({ kind: 'coin', box_2d: cell(i) })), count: 60 } : { pieces: [], count: 60 }), crops: (b) => ({ crops: b.images.map((_, i) => ({ n: i + 1, ...coin() })) }) }); r = await w.eng.scanAuto(photo, {});
    T('too many to list: asks for the clearest, says how many are left', [r.mode, r.items.length, r.more], ['multi', 3, 57]);
    w = world([], { auto: () => ({ pieces: [], count: 60 }) });
    T('still none: a clear message, not a wrong single result', await w.eng.scanAuto(photo, {}).catch((e) => /up to 20 at a time/.test(e.message)), true);
    w = world([], { auto: () => ({ clues: coin({ item_box: [100, 100, 500, 500] }) }) }); r = await w.eng.scanAuto(photo, {});
    T('new page on the old Worker: a normal single scan', [r.mode, !!r.items[0].seed], ['single', true]);

    // engines without a catalogue: never a value
    let reads = 0;
    const plain = M.plainMulti('gemini', { detect: async () => ({ pieces: grid.slice(0, 10) }), read: async () => { reads++; return { category: 'watch', name: 'Seiko', value_mid: 500, value_low: 400, value_high: 600, checks: [] }; } });
    r = await plain.scanAuto(photo, {});
    T('own-key engines: 8 read, 2 on a tap, no value even if the model gives one', [reads, st(r), r.items.every((x) => x.value === null), r.items[0].analysis.value_mid, r.items[0].analysis.price_basis], [8, 'done done done done done done done done waiting waiting', true, null, 'none']);
    T('own-key engines: reuse the single reading', (await M.plainMulti('claude', { detect: async () => ({ pieces: grid.slice(0, 1), single: { name: 'x' } }) }).scanAuto(photo, {})).items[0].seed, { engine: 'claude', raw: { name: 'x' } });
    // demo
    const demo = D.createDemoEngine(); const steps = [];
    r = await demo.scanAuto(null, { onItems: (l) => steps.push(l.map((x) => x.status).join(' ')) });
    T('demo: boxes first, then every end state', [steps[0], [...new Set(r.items.map((x) => x.status))].sort(), r.items.filter((x) => x.value).every((x) => x.value.sample && x.value.basis === 'sample' && x.value.source.url === null)], [Array(6).fill('found').join(' '), ['done', 'unsure', 'waiting'], true]);

    // the Worker's own rules
    const asked = []; let status = {};
    g.fetch = async (u, init) => {
      const url = String(u), m = url.match(/models\/([^:]+)/)?.[1];
      if (m) { const b = JSON.parse(init.body); asked.push([m, b.contents[0].parts.filter((x) => x.inline_data).length]); if (status[m]) return new Response('{}', { status: status[m] }); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"pieces":[],"reads":[],"count":0}' }] } }] })); }
      asked.push([url, 0]); return new Response('{"rates":{"USD":1.07},"date":"d"}');
    };
    const env = { GEMINI_API_KEY: 'x', TAVILY_API_KEY: 'x', GROUNDING: 'off' };
    const post = (mode, n, more) => W.fetch(new Request('https://l.test/identify', { method: 'POST', body: JSON.stringify({ mode, images: Array.from({ length: n }, () => ({ mime: 'image/jpeg', data: 'A'.repeat(200) })), ...more }) }), env, { waitUntil() {} }).then((x) => x.json());
    await post('crops', 6); await post('dates', 12); await post('auto', 1);
    T('Worker: at most 4 crops, 10 dates, 1 photo per call', asked.map((x) => x[1]), [4, 10, 1]);
    asked.length = 0;
    const peek = await W.fetch(new Request('https://l.test/market?kind=watch&brand=Ruhla&model=Eurochron&peek=1'), env, { waitUntil() {} }).then((x) => x.json());
    T('Worker: peek never searches', [peek.status, asked.length], ['not_cached', 0]);
    status = { 'gemini-3.8-flash': 429 }; asked.length = 0;
    await post('auto', 1, { notes: 'a' }); await post('auto', 1, { notes: 'b' });
    T('Worker: a model that said 429 is skipped on the next call', asked.map((x) => x[0]), ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.5-flash']);
  } finally {
    Object.assign(g, { fetch: saved.fetch, FileReader: saved.FileReader, Image: saved.Image, document: saved.document }); URL.createObjectURL = saved.c; URL.revokeObjectURL = saved.r;
    for (const k of ['Image', 'document', 'FileReader']) if (saved[k] === undefined) delete g[k];
  }
} catch (e) {
  fail('v2.7 check crashed: ' + (e.stack || e.message));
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
