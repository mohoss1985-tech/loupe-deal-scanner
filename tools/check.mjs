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
  T('20c VF = €0.20 face value', N.valueFromGrades(pr, 'vf', face, 'EUR'), { low: 0.2, mid: 0.2, high: 0.2, grade: 'vf', basis: 'face_value', face_only: true });
  T('20c no grade -> VF -> €0.20', N.valueFromGrades(pr, null, face, 'EUR').mid, 0.2);
  T('20c UNC: Numista says more (0.80)', N.valueFromGrades(pr, 'unc', face, 'EUR'), { low: 0.5, mid: 0.8, high: 0.8, grade: 'unc', basis: 'numista', face_only: false });
  T('20c no Numista prices -> face €0.20', N.valueFromGrades([], 'vf', face, 'EUR').mid, 0.2);
  T('Numista below face is floored at face', N.valueFromGrades([{ grade: 'vf', price: 0.1 }], 'vf', face, 'EUR').mid, 0.2);
  T('face not compared across currencies', N.valueFromGrades([{ grade: 'vf', price: 0.22 }], 'vf', face, 'USD'), { low: 0.22, mid: 0.22, high: 0.22, grade: 'vf', basis: 'numista', face_only: false });
  T('€2 commemorative: no face rule', N.faceValueInfo({ ...euro20, object_type: { name: 'Circulating commemorative coins' } }).applies, false);
  T('demonetised coin: no face rule', N.faceValueInfo({ ...euro20, value: { numeric_value: 1, currency: { name: 'Mark' } }, demonetization: { is_demonetized: true } }).applies, false);
  T('no prices, no face -> null', N.valueFromGrades([], 'vf', null, 'EUR').mid, null);
  // candidate ranking
  const de = { title: '20 Euro Cents (1st map)', issuer: { name: 'Germany, Federal Republic of' }, min_year: 2002, max_year: 2007, object_type: { name: 'Standard circulation coins' } };
  const at = { ...de, issuer: { name: 'Austria' } };
  const clues = { q: '20 euro cent', country: 'Germany', year: '2004' };
  T('Germany 20c ranks above Austria', N.candidateScore(de, clues) > N.candidateScore(at, clues), true);
  T('Germany 20c is a strong match', N.matchWord(N.candidateScore(de, clues)), 'Strong match');
  T('comp stats drop outliers', N.compStats([1, 10, 11, 12, 13, 14, 100]), { n: 5, low: 11, median: 12, high: 13 });
} catch (e) {
  fail('numis self-test crashed: ' + (e.stack || e.message));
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

console.log(oks.map((m) => '  ok   ' + m).join('\n'));
if (fails.length) {
  console.error(fails.map((m) => '  FAIL ' + m).join('\n'));
  console.error(`check: ${fails.length} failure(s)`);
  process.exit(1);
}
console.log(`check: all ${oks.length} passed`);
