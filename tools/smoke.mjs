#!/usr/bin/env node
// tools/smoke.mjs (Builder B). Live check of the real engines against the demo photos.
// Keys come ONLY from env and are never printed:
//   OPENROUTER_KEY=… GEMINI_KEY=… node tools/smoke.mjs [openrouter|gemini] [--tray-only|--no-tray] [--live]
// Each full run costs: 2 calls per appraisal + 1 per tray, per engine.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const only = args.find((a) => !a.startsWith('--'));
const keys = {
  openrouter: process.env.OPENROUTER_KEY || process.env.OPENROUTER_API_KEY || '',
  gemini: process.env.GEMINI_KEY || process.env.GEMINI_API_KEY || '',
};

// ---- minimal browser shims for Node ----
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.sessionStorage = globalThis.localStorage;
globalThis.FileReader = class {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((b) => {
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(b).toString('base64')}`;
      this.onload?.();
    }, (e) => this.onerror?.(e));
  }
};
globalThis.TARGET = 'pages';
if (args.includes('--debug')) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const t = Date.now();
    let model = '';
    try { model = JSON.parse(init.body || '{}').model || ''; } catch {}
    const r = await realFetch(url, init);
    const body = await r.clone().text();
    console.log(`  [fetch] ${init.method || 'GET'} ${String(url).replace(/\?.*$/, '').replace(/^https:\/\/[^/]+/, '')} ${model} -> ${r.status} in ${Date.now() - t}ms${r.ok ? '' : ' ' + body.slice(0, 220).replace(/\s+/g, ' ')}`);
    return r;
  };
}
store.set('loupe.keys.v1', JSON.stringify(Object.fromEntries(Object.entries(keys).filter(([, v]) => v))));

const imp = (p) => import(pathToFileURL(join(ROOT, 'src', p)).href);
const { createEngine } = await imp('engine/index.js');
const { computeDeal } = await imp('lib/deal.js');
const { validate } = await imp('lib/schema.js');
const { DEMO_IMG } = await imp('assets/demo/images.js');

const blobOf = (name) => {
  const [head, b64] = DEMO_IMG[name].split(',');
  return new Blob([Buffer.from(b64, 'base64')], { type: head.slice(5, head.indexOf(';')) });
};
const redact = (s) => String(s).replace(/(AIza|sk-or-)[\w-]+/g, '$1…');

let failed = 0;
for (const id of ['openrouter', 'gemini']) {
  if (only && only !== id) continue;
  if (!keys[id]) { console.log(`- ${id}: skipped (no ${id.toUpperCase()}_KEY in env)`); continue; }
  console.log(`\n== ${id} ==`);
  const eng = createEngine(id, { live: args.includes('--live') });
  try {
    const t = await eng.test();
    console.log('test:', t.ok ? `ok, model ${t.model}` : 'FAIL ' + t.error, t.limits ? `limits ${JSON.stringify(t.limits)}` : '');
    if (!t.ok) { failed++; continue; }
  } catch (e) { console.log('test crashed:', redact(e.message)); failed++; continue; }

  if (!args.includes('--tray-only')) {
    const t0 = Date.now();
    const stages = [];
    try {
      const a = await eng.appraise([blobOf('coin')], { kind: 'coin', currency: 'USD', market: 'US', notes: '', ask: 120 },
        (s, p) => stages.push(`${s}@${Date.now() - t0}ms`));
      const d = computeDeal(a, {});
      const v = validate(a);
      console.log('appraise:', stages.join(' '), `done@${Date.now() - t0}ms`);
      console.log(`  name="${a.name}" conf=${a.confidence}/${a.confidence_pct} checks=${a.checks.length} boxed=${a.checks.filter((c) => c.box_2d).length} original=${a.original_pct} cond=${a.condition_pct}`);
      console.log(`  value ${a.value_low}/${a.value_mid}/${a.value_high} ${a.currency} basis=${a.price_basis} sources=${a.sources.length} item_box=${JSON.stringify(a.item_box)}`);
      console.log(`  deal: ${d.verdict} max_pay=${d.max_pay} open=${d.open_with}  validate=${v.ok ? 'ok' : v.errors.join(', ')}`);
      if (!v.ok || stages.length !== 4) failed++;
    } catch (e) { console.log('appraise FAIL:', e.code, redact(e.message), e.retryAfter ? `retry ${e.retryAfter}s` : ''); failed++; }
  }

  if (!args.includes('--no-tray')) {
    const t1 = Date.now();
    try {
      const tr = await eng.scanTray(blobOf('tray'), { kind: 'watch', currency: 'USD', market: 'US' });
      console.log(`tray: ${tr.items.length} items in ${Date.now() - t1}ms, summary="${tr.summary}"`);
      for (const it of tr.items) console.log(`  ${it.best ? '*' : ' '}${it.label} ${it.guess} ${it.est_low}-${it.est_high} score=${it.score} box=${JSON.stringify(it.box_2d)}`);
      if (!tr.items.length) failed++;
    } catch (e) { console.log('tray FAIL:', e.code, redact(e.message)); failed++; }
  }
}
console.log(failed ? `\nsmoke: ${failed} failure(s)` : '\nsmoke: ok');
process.exit(failed ? 1 : 0);
