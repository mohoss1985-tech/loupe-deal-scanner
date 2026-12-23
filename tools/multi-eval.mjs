#!/usr/bin/env node
// tools/multi-eval.mjs (v2.7). Measures scanAuto on tools/fixtures/multi with the real engine and the Worker code in Node.
//   GEMINI_API_KEY=… NUMISTA_API_KEY=… node tools/multi-eval.mjs [file.jpg …] [--detect] [--search] [--json out.json]
// --detect: boxes only (1 AI call per photo). --search: allow web searches for watches (2 credits each); off by default.
// Answers are kept in LOUPE_KV (a file) when set, so a second run costs nothing. Keys are never printed.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom } from './dom-shim.mjs';

globalThis.TARGET = 'pages';
const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/multi'), args = process.argv.slice(2);
const truth = JSON.parse(readFileSync(join(DIR, 'truth.json'))).files;
const cleanup = installDom();
const { default: worker } = await import('../worker/src/index.js');
const { createPreciseEngine, PRECISE_API } = await import('../src/engine/precise.js');
const { cleanPieces } = await import('../src/lib/multi.js');

const kvFile = process.env.LOUPE_KV, store = new Map(kvFile && existsSync(kvFile) ? JSON.parse(readFileSync(kvFile)) : []);
const save = () => kvFile && writeFileSync(kvFile, JSON.stringify([...store]));
const env = {
  NUMISTA_API_KEY: process.env.NUMISTA_API_KEY, GEMINI_API_KEY: process.env.GEMINI_API_KEY, GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-3.8-flash', GROUNDING: 'off',
  TAVILY_API_KEY: args.includes('--search') ? process.env.TAVILY_API_KEY : undefined,
  CACHE: { get: async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null), put: async (k, v) => { store.set(k, v); } },
};
const used = { gemini: 0, gemini_ok: 0, numista: 0, tavily: 0 };
let log = [], ip = '';
const net = globalThis.fetch;
globalThis.fetch = async (u, init) => {
  const url = String(u?.url || u), t0 = Date.now();
  if (url.startsWith(PRECISE_API)) {
    const path = url.slice(PRECISE_API.length), mode = init?.body ? JSON.parse(init.body).mode || 'identify' : '';
    const q = new Request('https://local.test' + path, init);
    q.headers.set('CF-Connecting-IP', ip); // each photo is its own minute
    const r = await worker.fetch(q, env, { waitUntil() {} });
    log.push({ path: path.split('?')[0] + (mode && ':' + mode), ms: Date.now() - t0, status: r.status });
    return r;
  }
  const who = /generativelanguage/.test(url) ? 'gemini' : /numista/.test(url) ? 'numista' : /tavily/.test(url) ? 'tavily' : null;
  if (who) used[who]++;
  const r = await net(u, init);
  if (who === 'gemini') { if (r.ok) used.gemini_ok++; else console.log(`      (${url.match(/models\/([^:]+)/)?.[1]} answered ${r.status})`); }
  return r;
};

const iou = (a, b) => { const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]); if (w <= 0 || h <= 0) return 0; const i = w * h, ar = (x) => (x[2] - x[0]) * (x[3] - x[1]); return i / (ar(a) + ar(b) - i); };
function size(buf) { let i = 2; while (i < buf.length) { const m = buf[i + 1], l = buf.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc3) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)]; i += 2 + l; } }

const files = args.filter((a) => /\.jpg$/.test(a)), rows = [], dump = {};
for (const f of files.length ? files : Object.keys(truth)) {
  const buf = readFileSync(/\//.test(f) ? f : join(DIR, f)), T = truth[f] || { items: [], maybe: [] }, [W, H] = size(buf), blob = new Blob([buf], { type: 'image/jpeg' });
  const engine = createPreciseEngine({ currency: 'EUR' });
  log = []; ip = f; let first = null; const t0 = Date.now();
  let res;
  try {
    if (args.includes('--detect')) {
      const { shrink, toB64 } = await import('../src/lib/util.js');
      const r = await fetch(PRECISE_API + '/identify', { method: 'POST', body: JSON.stringify({ mode: 'auto', focus: args.includes('--focus') || undefined, kind: '', notes: '', images: [{ mime: 'image/jpeg', data: await toB64(await shrink(blob, 1536)) }] }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.message);
      const c = cleanPieces(j.pieces); res = { items: c.pieces, more: c.more, mode: '-', raw: j.pieces.length };
    } else res = await engine.scanAuto(blob, { currency: 'EUR', onItems: () => { first ??= Date.now() - t0; } });
  } catch (e) { console.log(`${f}: FAILED ${e.code || ''} ${e.message}`); save(); continue; }
  const ms = Date.now() - t0;
  const px = (b) => [b[1] * W / 1000, b[0] * H / 1000, b[3] * W / 1000, b[2] * H / 1000];
  const hit = new Map(), extra = [], ignored = []; let loose = 0;
  const within = (t, b) => { const w = Math.min(t[2], b[2]) - Math.max(t[0], b[0]), h = Math.min(t[3], b[3]) - Math.max(t[1], b[1]); return w > 0 && h > 0 && w * h >= 0.85 * (t[2] - t[0]) * (t[3] - t[1]); };
  for (const it of res.items) {
    const b = px(it.box_2d);
    const best = T.items.map((t, i) => [iou(b, t.box), i]).sort((a, c) => c[0] - a[0])[0];
    const wide = best && best[0] < 0.4 && best[0] >= 0.25 && within(T.items[best[1]].box, b); // right piece, box too generous
    if (best && (best[0] >= 0.4 || wide) && !hit.has(best[1])) { hit.set(best[1], { it, iou: best[0] }); if (wide) loose++; }
    else if (T.maybe.some((m) => iou(b, m) > 0.25)) ignored.push(it); else extra.push(it);
  }
  const names = [...hit].map(([i, h]) => ({ want: T.items[i].is, got: [h.it.name, h.it.analysis?.origin].filter(Boolean).join(' '), it: h.it }));
  const norm = (s) => String(s || '').toLowerCase().replace(/cents\b/g, 'cent').replace(/euros\b/g, 'euro');
  const right = names.filter((x) => x.want && x.got && new RegExp(x.want).test(norm(x.got))).length, wrong = names.filter((x) => x.want && x.it.status === 'done' && !new RegExp(x.want).test(norm(x.got))).length;
  const row = { photo: f, mode: res.mode, present: T.items.length || '~60', found: T.items.length ? hit.size : res.items.length, false: T.items.length ? extra.length : (T.decoys || []).length ? res.items.filter((x) => T.decoys.some((d) => { const b = px(x.box_2d), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2; return cx > d[0] && cx < d[2] && cy > d[1] && cy < d[3]; })).length : 0, loose, more: res.more,
    named_right: right, done_but_wrong: wrong, priced: res.items.filter((x) => x.value).length, ai: log.filter((x) => x.path.startsWith('/identify')).length, api: log.length, first_s: first && +(first / 1000).toFixed(1), total_s: +(ms / 1000).toFixed(1) };
  rows.push(row);
  console.log('\n' + JSON.stringify(row));
  console.log('   ' + log.filter((x) => x.path.startsWith('/identify') || x.status !== 200).map((x) => `${x.path} ${x.status} ${(x.ms / 1000).toFixed(1)}s`).join(' · '));
  if (!args.includes('--detect')) for (const it of res.items) console.log(`   ${String(it.label).padStart(2)} ${it.status.padEnd(7)} ${it.kind.padEnd(8)} ${it.name || '-'} | ${it.value ? `${it.value.low}-${it.value.high} ${it.value.currency} ${it.value.basis} ${it.value.source.url}` : 'no value'} | ${it.message || ''}`);
  for (const [i, t] of T.items.entries()) if (!hit.has(i)) console.log(`   missed: ${t.is || 'item'} at ${t.box}`);
  for (const x of names) if (x.want && !new RegExp(x.want).test(norm(x.got))) console.log(`   #${x.it.label} (${x.it.status}) read as "${x.got || '-'}", is ${x.want}`);
  for (const x of extra) console.log(`   false: ${x.kind} ${x.name || ''} at ${px(x.box_2d).map(Math.round)}`);
  dump[f] = { row, items: res.items.map(({ crop, seed, ...x }) => ({ ...x, clues: seed?.clues, reads: seed?.reads })) };
  save();
}
console.table(rows);
console.log('calls to the outside: ' + JSON.stringify(used));
const out = args[args.indexOf('--json') + 1];
if (args.includes('--json')) writeFileSync(out, JSON.stringify(dump, null, 1));
save(); cleanup();
