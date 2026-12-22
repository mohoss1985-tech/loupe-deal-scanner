// main.js (Builder A). Routing, state, dock, toasts, scan flow, stats timing, and computeDeal before hud.verdict.
// The only file that imports across areas (§8).
import { esc, fmt, shrink, thumb, cropBox, LoupeError } from './lib/util.js';
import { computeDeal } from './lib/deal.js';
import { loadSettings, saveSettings } from './lib/settings.js';
import { recordScan, logFeedback } from './lib/stats.js';
import { pickEngine, engineStatus } from './engine/index.js';
import { createDemoEngine, demoImageBlob, DEMO_ITEMS } from './engine/demo.js';
import { DEMO_IMG } from './assets/demo/images.js';
import { initStore } from './store.js';
import { canLiveCamera, startCamera, fileFallback } from './ui/camera.js';
import { createOverlay } from './ui/overlay.js';
import { createHud, uiIcon, uiMoney, uiVibrate } from './ui/hud.js';
import { createSheet, sheetCurSymbol } from './ui/sheet.js';
import { confirmCandidates, confirmYear } from './ui/confirm.js';
import { renderSettings, LOUPE_VERSION } from './ui/settings.js';
import { renderCollection } from './ui/collection.js';

globalThis.TARGET ??= 'pages';

const mnEl = (id) => document.getElementById(id);
const MN_STAGE_TEXT = {
  start: 'Looking closely…',
  identify: 'Checking originality…',
  originality: 'Grading condition…',
  condition: 'Finding resale prices…',
  resale: 'Working out your deal…',
};
const MN_KIND_LABEL = { watch: 'Watch', banknote: 'Banknote', coin: 'Coin', auto: 'Not sure' };
const MN_HINT = { single: 'Point at one piece and tap', tray: 'Fit the whole tray in the frame' };
const MN_FIRSTRUN_KEY = 'loupe.firstrun.v1';
const MN_KIND_MIGRATED = 'loupe.kind.v21';      // v2.1: the item type defaults to "Not sure" (auto), not Watch
/** The 3 bench samples (real demo pieces from engine/demo.js). */
const MN_SAMPLES = [
  { id: 'ruhla', label: 'Ruhla watch', full: 'Ruhla Eurochron service watch' },
  { id: 'note', label: '$1 note, 1957', full: 'US $1 Silver Certificate 1957' },
  { id: 'coin', label: 'Morgan dollar', full: 'Morgan silver dollar 1921' },
];
const MN_PRECISE_OFFLINE = 'Precise engine offline right now. Try the demo, or Loupe inside Claude.';
const MN_PARAMS = new URLSearchParams(location.search);
const MN_REDUCED = matchMedia('(prefers-reduced-motion: reduce)');

const mn = {
  settings: loadSettings(),
  engine: null,
  store: null,
  hud: null,
  sheet: null,
  overlay: null,
  cam: null,            // live camera handle from ui/camera.js
  camGen: 0,            // bumps on every stop, so a late start can tell it was cancelled
  camStarting: false,
  camState: 'off',      // live | lens-artifact | lens-nocam | lens-denied | lens-demo
  staged: [],           // [{blob, url}] up to 4
  ask: null,
  askAuto: false,       // ask was filled by the demo item, not the user
  notes: '',
  mode: 'single',
  scan: null,           // AbortController of the running scan
  last: null,           // {a, deal, blob, still, fromTray, saved, demoId}
  tray: null,           // {tray, blob, still}
  stillUrl: null,
  retry: null,
  route: 'camera',
};

/* ---------------- helpers ---------------- */
function mnParseAsk(v) {
  const n = parseFloat(String(v ?? '').replace(/[^\d.,]/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function mnToast(text, { action, onAction, ms = 3200 } = {}) {
  const host = mnEl('toasts');
  host.innerHTML = '';
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.innerHTML = `<p>${esc(text)}</p>${action ? `<button type="button" class="btn sm">${esc(action)}</button>` : ''}`;
  host.appendChild(t);
  let done = false;
  const close = () => {
    if (done) return; done = true;
    t.classList.add('out');
    setTimeout(() => t.remove(), MN_REDUCED.matches ? 0 : 140);
  };
  if (action) t.querySelector('button').onclick = async () => { close(); try { await onAction?.(); } catch {} };
  setTimeout(close, ms);
}
document.addEventListener('loupe:toast', (e) => {
  const d = e.detail || {};
  mnToast(d.text, { action: d.action, onAction: d.onAction, ms: d.ms });
});

function mnApplyTheme() {
  const t = mn.settings.theme;
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

function mnRefreshEngine() {
  mn.engine = pickEngine(mn.settings);
  mnBadge(mn.engine.id === 'demo');
}

/** The precise Worker is unreachable (no network, not deployed, 404/5xx from the edge). */
function mnPreciseDown(eng, e) {
  return eng.id === 'precise' && (e.code === 'network' || e.code === 'cors' || (e.code === 'bad_output' && /refused the request \((404|5\d\d)\)/.test(e.message || '')));
}

function mnBadge(on) { mnEl('demoBadge').hidden = !on; }

/** Samples always run on the demo engine, without switching the user's real engine (fixes the demo dead end). */
let mnDemoEng = null;
function mnDemo() { return mn.engine.id === 'demo' ? mn.engine : (mnDemoEng ??= createDemoEngine(mn.settings)); }
const mnIsDemo = () => mn.engine.id === 'demo';

function mnSetStatus(text) {
  const s = mnEl('status');
  if (!text) { s.hidden = true; return; }
  const span = mnEl('statusText');
  s.hidden = false;
  if (span.textContent !== text) {
    span.style.opacity = '0';
    setTimeout(() => { span.textContent = text; span.style.opacity = '1'; }, MN_REDUCED.matches ? 0 : 100);
  }
}

function mnHaptic(p) { uiVibrate(p); }

function mnFlash() {
  const f = mnEl('flash');
  f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  mnHaptic(10);
}

/* ---------------- stage ---------------- */
function mnShowStill(blobOrUrl) {
  const img = mnEl('still');
  if (mn.stillUrl) { try { URL.revokeObjectURL(mn.stillUrl); } catch {} mn.stillUrl = null; }
  const url = typeof blobOrUrl === 'string' ? blobOrUrl : (mn.stillUrl = URL.createObjectURL(blobOrUrl));
  return new Promise((res) => {
    img.onload = () => {
      mnEl('frame').style.setProperty('--ar', String((img.naturalWidth || 4) / (img.naturalHeight || 3)));
      res();
    };
    img.onerror = () => res();
    img.src = url;
    img.hidden = false;
    img.alt = 'Photo being checked';
    const st = mnEl('stage');
    st.classList.add('still');
    mnStopCamera(); // photo taken: release the camera (iOS green dot) while a still is on screen
    mnEl('video').hidden = true;
    mnEl('lenswrap').hidden = true;
  });
}

function mnClearStill() {
  const st = mnEl('stage');
  st.classList.remove('still', 'hashud', 'tray');
  const img = mnEl('still');
  img.hidden = true;
  img.removeAttribute('src');
  mnEl('frame').style.removeProperty('--ar');
}

function mnSamplesHtml(cls = 'samples') {
  return `<div class="${cls}" role="group" aria-labelledby="${cls}-t">
    <p class="samples-t" id="${cls}-t">No piece to hand? Try a sample</p>
    <div class="samples-row">${MN_SAMPLES.map((x) => `<button type="button" class="sample" data-sample="${x.id}" aria-label="Try a sample: ${esc(x.full)}">
      <img src="${DEMO_IMG[x.id] || ''}" alt="" width="72" height="72" decoding="async"><span>${esc(x.label)}</span></button>`).join('')}</div>
  </div>`;
}

/** Home "bench": brass reticle, one primary action, 3 samples. Replaces the v1 lens (audit P0-2). */
function mnLens(kind) {
  const w = mnEl('lenswrap');
  const artifact = TARGET === 'artifact';
  let glyph = 'camera', title = 'Photo of one piece', sub = 'Front first, then the back. Up to 4 photos.', act = 'photos', label = 'Choose photos', second = '';
  if (mnIsDemo()) {
    glyph = 'scan'; title = 'Sample mode'; act = 'demo'; label = 'Scan a sample';
    sub = artifact ? "This copy can't read your own photos. Open Loupe inside Claude to scan yours."
      : 'See how Loupe works on real sample pieces. To scan your own, switch to Precise in Settings.';
    second = artifact ? '' : '<a class="btn ghost" href="#settings">Settings</a>';
  } else if (kind === 'lens-denied') {
    glyph = 'camera-off'; title = 'Camera is off for this site';
    sub = "Allow it in your browser's site settings and reload, or choose photos instead.";
  } else if (kind === 'lens-artifact') {
    act = 'capture'; label = 'Take a photo';
    sub = mn.engine.id === 'claude' ? 'Front first, then the back. Free inside Claude.' : sub;
  } else if (kind === 'lens-nocam-found') {
    title = 'No camera found'; sub = 'Choose photos of one piece instead: front first, then the back.';
  }
  w.innerHTML = `<div class="bench">
    <div class="bench-frame" role="group" aria-labelledby="bench-t">
      <i class="bk tl" aria-hidden="true"></i><i class="bk tr" aria-hidden="true"></i><i class="bk bl" aria-hidden="true"></i><i class="bk br" aria-hidden="true"></i>
      <span class="bench-glyph">${uiIcon(glyph)}</span>
      <h2 class="bench-t" id="bench-t">${esc(title)}</h2>
      <p class="bench-s">${esc(sub)}</p>
      <div class="bench-acts"><button type="button" class="btn brass lg" data-lens="${act}">${uiIcon(act === 'demo' ? 'search' : act === 'capture' ? 'camera' : 'image', 'b')}${esc(label)}</button>${second}</div>
    </div>
    ${mnSamplesHtml()}
  </div>`;
  w.hidden = false;
  w.querySelectorAll('[data-lens]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.lens;
    if (a === 'capture') mnEl('capIn').click();
    else if (a === 'photos') mnEl('galIn').click();
    else if (a === 'demo') mnTryDemo();
  }));
  mnFirstRun();
}

/** Engine-aware dock row (audit P0-1, P0-3). Only on the live camera; the bench carries its own copy. */
function mnFirstRun() {
  const fr = mnEl('firstrun');
  let seen = false;
  try { seen = !!localStorage.getItem(MN_FIRSTRUN_KEY); } catch {}
  const live = mn.camState === 'live' && (mn.route === 'camera' || mn.route === 'tray');
  if (live && mnIsDemo()) {
    fr.innerHTML = `<p><b>Sample mode.</b> The shutter scans a sample. Your own photos need the Precise engine.</p><a class="btn sm" href="#settings">Settings</a>`;
    fr.hidden = false;
  } else if (live && !seen && mn.mode === 'single') {
    fr.innerHTML = `<p>No piece to hand?</p><div class="minisamples">${MN_SAMPLES.map((x) => `<button type="button" class="sample mini" data-sample="${x.id}" aria-label="Try a sample: ${esc(x.full)}"><img src="${DEMO_IMG[x.id] || ''}" alt="" width="44" height="44"></button>`).join('')}</div>`;
    fr.hidden = false;
  } else { fr.hidden = true; fr.innerHTML = ''; }
  mnEl('hint').textContent = live && mnIsDemo() ? 'Tap the shutter for a sample' : MN_HINT[mn.mode];
  mnShutterLabel();
}

async function mnStartStage() {
  mnClearStill();
  if (MN_PARAMS.get('cam') === 'denied') { mn.camState = 'lens-denied'; mnLens(mn.camState); return; }
  if (TARGET === 'artifact') { mn.camState = 'lens-artifact'; mnLens(mn.camState); return; }
  if (!canLiveCamera()) { mn.camState = 'lens-nocam'; mnLens(mn.camState); return; }
  if (mn.cam) { mnEl('video').hidden = false; mnEl('lenswrap').hidden = true; mnFirstRun(); return; }
  if (mn.camStarting) return; // idempotent: a start is already in flight
  try {
    const v = mnEl('video');
    v.hidden = false;
    mnEl('lenswrap').hidden = true;
    const gen = ++mn.camGen;
    mn.camStarting = true;
    let h;
    try { h = await startCamera(v, { onError: mnCamError }); } finally { mn.camStarting = false; }
    // left the scan view (or went to the background) while the permission/stream was starting: release it at once
    if (gen !== mn.camGen || document.hidden || !(mn.route === 'camera' || mn.route === 'tray') || mn.scan || mn.tray) {
      try { h.stop(); } catch {}
      v.hidden = true;
      return;
    }
    mn.cam = h;
    mn.camState = 'live';
    mnFirstRun();
  } catch (err) { mnCamError(err); }
}

function mnCamError(err) {
  mn.cam = null;
  mnEl('video').hidden = true;
  const n = err?.name || '';
  mn.camState = n === 'NotAllowedError' || n === 'SecurityError' ? 'lens-denied' : (n === 'NotFoundError' || n === 'OverconstrainedError' ? 'lens-nocam-found' : 'lens-nocam');
  if (mn.route === 'camera' || mn.route === 'tray') mnLens(mn.camState);
}

function mnStopCamera() {
  mn.camGen++; // invalidates any start still in flight
  try { mn.cam?.stop(); } catch {}
  mn.cam = null;
}

/* ---------------- dock ---------------- */
function mnRenderThumbs() {
  const t = mnEl('thumbs');
  if (!mn.staged.length) { t.hidden = true; t.innerHTML = ''; mnShutterLabel(); return; }
  t.hidden = false;
  t.innerHTML = mn.staged.map((x, i) => `<span class="t"><img src="${x.url}" alt="Photo ${i + 1}"><button type="button" class="x" data-k="${i}" aria-label="Remove photo ${i + 1}">${uiIcon('x')}</button></span>`).join('')
    + `<p>${mn.staged.length < 4 ? `${mn.staged.length} of 4. Add the back or details, then tap Scan.` : '4 of 4. Tap Scan.'}</p>`;
  t.querySelectorAll('.x').forEach((b) => b.addEventListener('click', () => {
    const [x] = mn.staged.splice(+b.dataset.k, 1);
    try { URL.revokeObjectURL(x.url); } catch {}
    mnRenderThumbs();
  }));
  mnShutterLabel();
}

function mnShutterLabel() {
  const n = mn.staged.length;
  const sample = !n && mnIsDemo();
  mnEl('shutterCore').textContent = n ? String(n) : (sample ? 'Sample' : '');
  mnEl('shutter').classList.toggle('sample', sample);
  mnEl('shutter').setAttribute('aria-label', n ? `Scan ${n} photo${n > 1 ? 's' : ''}` : sample ? (mn.mode === 'tray' ? 'Scan the sample tray' : 'Scan a sample') : (mn.mode === 'tray' ? 'Scan tray' : 'Scan'));
}

async function mnAddFiles(files, scanNow) {
  if (mnIsDemo()) return mnDemoOwnPhoto();
  for (const f of files) {
    if (mn.staged.length >= 4) { mnToast('Up to 4 photos per piece.'); break; }
    try {
      const blob = await shrink(f, 2560);
      mn.staged.push({ blob, url: URL.createObjectURL(blob) });
    } catch { mnToast("Couldn't read that image. Try another photo."); }
  }
  mnRenderThumbs();
  if (scanNow || mn.mode === 'tray') mnShutter(); else mnResumeCamera();
}

// back on the scan view with nothing running: bring the viewfinder back (idempotent)
function mnResumeCamera() {
  if (!document.hidden && (mn.route === 'camera' || mn.route === 'tray') && !mn.tray && !mn.scan && !mn.cam && mn.camState === 'live') mnStartStage();
}

function mnSetMode(m) {
  mn.mode = m;
  mnEl('segSingle').setAttribute('aria-pressed', String(m === 'single'));
  mnEl('segTray').setAttribute('aria-pressed', String(m === 'tray'));
  mnEl('hint').textContent = MN_HINT[m];
  mnFirstRun();
}

function mnSetKind(k) {
  mn.settings.kind = k;
  saveSettings(mn.settings);
  mnEl('modeLabel').textContent = MN_KIND_LABEL[k] || 'Not sure';
  document.querySelectorAll('#modeMenu [data-kind]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.kind === k)));
}

function mnSyncAskField() {
  if (mn.ask == null) mn.askCur = null;
  mnEl('ask').value = mn.ask == null ? '' : String(mn.ask);
  mnEl('askCur').textContent = sheetCurSymbol(mn.askCur || mn.settings.currency);
}

function mnDockScanning(on) {
  mnEl('dock').classList.toggle('scanning', on);
  mnEl('status').classList.toggle('scanning', on);
}

/* ---------------- scanning ---------------- */
function mnOpts(extra = {}, demo = mnIsDemo()) {
  return {
    kind: mn.settings.kind || 'auto',
    currency: mn.settings.currency,
    market: mn.settings.market,
    notes: mn.notes,
    live: !!mn.settings.live,
    signal: mn.scan?.signal,
    ask: demo && (mn.ask == null || mn.askAuto) ? undefined : mn.ask,
    // precise engine: the user confirms the catalogue match before any price lookup
    confirm: (cands, ctx) => confirmCandidates(cands, { ...ctx, signal: extra.signal || mn.scan?.signal }),
    // v2.5: the date is hard to read -> the user taps the year (never a guessed year stated as fact)
    confirmYear: (ctx) => confirmYear({ ...ctx, signal: extra.signal || mn.scan?.signal }),
    ask_currency: mn.askCur || mn.settings.currency,
    ...extra,
  };
}

// Demo mode only knows its sample pieces. Never pretend to identify the user's own photo.
function mnDemoOwnPhoto() {
  mnClearStaged();
  if (TARGET === 'artifact') { mnToast("Sample mode can't read your own photos. Open Loupe inside Claude to scan yours.", { ms: 8000 }); return; }
  mnToast("Sample mode can't read your own photos. Switch to the Precise engine in Settings.", { action: 'Settings', onAction: () => { location.hash = '#settings'; }, ms: 8000 });
}

async function mnShutter() {
  if (mn.scan) return;
  const demo = mn.engine.id === 'demo';
  if (mn.mode === 'tray') {
    let blob = mn.staged[0]?.blob;
    if (!blob && mn.cam && !demo) { mnFlash(); blob = await mn.cam.capture(); }
    if (blob && demo) return mnDemoOwnPhoto();
    if (!blob && demo) blob = await demoImageBlob('tray');
    if (!blob) { mnEl('capIn').click(); return; }
    mnClearStaged();
    return mnScanTray(blob);
  }
  if (mn.staged.length) {
    const blobs = mn.staged.map((x) => x.blob);
    mnClearStaged(false);
    return mnScan(blobs, {});
  }
  if (demo) return mnDemoScan();
  if (mn.cam) {
    mnFlash();
    try { const b = await mn.cam.capture(); return mnScan([await shrink(b, 2560)], {}); } catch { mnToast("Couldn't take the photo. Try again."); return; }
  }
  mnEl('capIn').click();
}

function mnClearStaged(revoke = true) {
  if (revoke) mn.staged.forEach((x) => { try { URL.revokeObjectURL(x.url); } catch {} });
  mn.staged = [];
  mnRenderThumbs();
}

async function mnDemoScan(demoId, extra = {}) {
  const item = demoId ? DEMO_ITEMS.find((x) => x.id === demoId) : DEMO_ITEMS[mnDemoScan.i++ % DEMO_ITEMS.length];
  const blob = await demoImageBlob(item.id);
  return mnScan([blob], { demoId: item.id, ...extra });
}
mnDemoScan.i = 0;

function mnTryDemo() {
  mnDismissFirstRun();
  if (mn.mode === 'tray') return demoImageBlob('tray').then((b) => mnScanTray(b, { sample: true }));
  return mnDemoScan();
}

function mnDismissFirstRun() {
  try { localStorage.setItem(MN_FIRSTRUN_KEY, '1'); } catch {}
  if (!mnIsDemo()) { mnEl('firstrun').hidden = true; }
}

function mnPushRoute(r) {
  if (location.hash !== '#' + r) history.pushState(null, '', '#' + r);
  mn.route = r;
  document.body.dataset.route = r === 'tray' ? 'camera' : r;
  document.body.dataset.view = r;
}

async function mnScan(blobs, { demoId, fromTray = false, year = null } = {}) {
  mn.scan?.abort();
  const ctrl = new AbortController();
  mn.scan = ctrl;
  mnStopCamera(); // the frame is captured; the camera is no longer needed
  if (mnIsDemo() && !demoId) { mn.scan = null; return mnDemoOwnPhoto(); }
  const eng = demoId ? mnDemo() : mn.engine;
  const sample = eng.id === 'demo';
  // a sample's asking price never leaks into a real scan (audit P1-2)
  if (!sample && mn.askAuto) { mn.ask = null; mn.askAuto = false; mnSyncAskField(); }
  mnBadge(sample);
  mn.retry = () => mnScan(blobs, { demoId, fromTray, year });
  mn.lastBlobs = blobs;
  mnDismissFirstRun();
  if (!fromTray) mnSetMode('single');
  mnFlash();
  mnPushRoute('result');
  mnEl('pill').hidden = true;
  mnEl('hint').hidden = true;
  await mnShowStill(blobs[0]);
  mnEl('stage').classList.add('hashud');
  mnEl('stage').classList.remove('tray');
  mn.overlay.clear();
  mn.overlay.reticle('scanning');
  mn.hud.reset();
  mn.hud.stage('start', sample && (mn.ask == null || mn.askAuto) ? {} : { ask: mn.ask, currency: mn.settings.currency });
  mn.sheet.hide();
  if (matchMedia('(min-width: 960px)').matches) mn.sheet.idle(`<div class="idle-wait"><p class="sec-title">Reading the piece…</p><p class="muted">The verdict lands here.</p></div>`);
  mnDockScanning(true);
  mnSetStatus(MN_STAGE_TEXT.start);

  const t0 = performance.now();
  let tFirst = null;
  try {
    const a = await eng.appraise(blobs, mnOpts({ signal: ctrl.signal, demoId, year }, sample), (stage, p) => {
      if (ctrl.signal.aborted || mn.scan !== ctrl) return;
      if (tFirst == null) tFirst = performance.now() - t0;
      mn.hud.stage(stage, p);
      if (stage === 'identify' && p.item_box) mn.overlay.reticle('locked', p.item_box);
      if (stage === 'originality') mn.overlay.checks(p.checks || [], (i) => { mn.sheet.focusCheck(i); mn.overlay.focusCheck(i); });
      if (stage === 'resale' && p.item_box && p.value_mid != null) mn.overlay.priceTag(p.item_box, '≈ ' + uiMoney(p.value_mid, p.currency));
      mnSetStatus(MN_STAGE_TEXT[stage]);
    });
    if (mn.scan !== ctrl) return;
    if (sample && (mn.ask == null || mn.askAuto) && a.ask != null) { mn.ask = a.ask; mn.askAuto = true; mnSyncAskField(); }
    const deal = computeDeal(a, mn.settings.deal);
    a.deal = deal;
    a.notes = mn.notes || null;
    mn.last = { a, deal, blob: blobs[0], fromTray, saved: false, demoId };
    // fill any overlay pieces an engine without staged callbacks skipped
    mn.overlay.reticle(a.item_box ? 'locked' : 'idle', a.item_box || undefined); // never leave the scan line sweeping
    if (a.checks?.length) mn.overlay.checks(a.checks, (i) => { mn.sheet.focusCheck(i); mn.overlay.focusCheck(i); });
    if (a.item_box && a.value_mid != null) mn.overlay.priceTag(a.item_box, '≈ ' + uiMoney(a.value_mid, a.currency));
    mn.hud.verdict(deal, a);
    mn.sheet.show(a, deal, { notes: mn.notes, fromTray, saved: false });
    mnSetStatus(null);
    mnDockScanning(false);
    recordScan({ t_first: tFirst, t_verdict: performance.now() - t0, verdict: deal.verdict, priced: a.ask != null });
  } catch (err) {
    if (mn.scan !== ctrl) return;
    mnSetStatus(null);
    mnDockScanning(false);
    const e = err instanceof LoupeError ? err : new LoupeError(err?.code || 'network', err?.message);
    if (e.code === 'aborted') { mn.scan = null; return; }
    mn.overlay.reticle('idle');
    if (mnPreciseDown(eng, e)) e.uiText = MN_PRECISE_OFFLINE;
    mn.hud.error(e, () => mn.retry?.());
    if (e.code === 'no_key') mnToast('Add a key in Settings, or use the demo.', { action: 'Settings', onAction: () => { location.hash = '#settings'; } });
  } finally {
    if (mn.scan === ctrl) mn.scan = null;
  }
}

async function mnScanTray(blob, { sample = mnIsDemo() } = {}) {
  mn.scan?.abort();
  const ctrl = new AbortController();
  mn.scan = ctrl;
  mnStopCamera();
  const eng = sample ? mnDemo() : mn.engine;
  mnBadge(sample);
  mn.retry = () => mnScanTray(blob, { sample });
  mnDismissFirstRun();
  mnFlash();
  mnPushRoute('tray');
  mnEl('hint').hidden = true;
  mn.hud.hide();
  mn.sheet.hide();
  mn.overlay.clear();
  await mnShowStill(blob);
  mnEl('stage').classList.add('tray');
  mnEl('stage').classList.remove('hashud');
  mn.overlay.reticle('scanning');
  const pill = mnEl('pill');
  pill.hidden = false;
  pill.textContent = 'Market scan · finding pieces…';
  mnDockScanning(true);
  mnSetStatus(MN_STAGE_TEXT.start);
  try {
    const tray = await eng.scanTray(blob, mnOpts({ signal: ctrl.signal }, sample));
    if (mn.scan !== ctrl) return;
    mn.tray = { tray, blob, sample };
    mnRenderTray();
  } catch (err) {
    if (mn.scan !== ctrl) return;
    const e = err instanceof LoupeError ? err : new LoupeError(err?.code || 'network', err?.message);
    if (e.code === 'aborted') return;
    pill.innerHTML = '';
    if (mnPreciseDown(eng, e)) e.uiText = MN_PRECISE_OFFLINE;
    pill.textContent = e.code === 'rate_limited' ? `Free limit reached. Try again in ${e.retryAfter || 40} s.` : (e.uiText || e.message || "Couldn't reach the engine. Check your connection.");
    mn.hud.reset();
    mn.hud.error(e, () => mn.retry?.());
    mnEl('stage').classList.add('hashud');
  } finally {
    if (mn.scan === ctrl) mn.scan = null;
    mnSetStatus(null);
    mnDockScanning(false);
  }
}

function mnRenderTray() {
  const { tray } = mn.tray;
  const pill = mnEl('pill');
  pill.hidden = false;
  const best = tray.items.find((x) => x.best);
  const sum = tray.items.length ? `${tray.items.length} piece${tray.items.length > 1 ? 's' : ''}${best ? ` · best: #${best.label}` : ''}` : 'No pieces found. Move closer and try again.';
  pill.textContent = sum;
  mn.overlay.reticle('idle');
  mn.overlay.tray(tray, mnPickTray);
  mn.sheet.showTray(tray, mnPickTray);
}

async function mnPickTray(item) {
  if (!item || !mn.tray) return;
  if (mn.tray.sample && !item.demo_id) {
    const best = mn.tray.tray.items.find((x) => x.demo_id);
    mnToast(`In the demo only piece ${best?.label || 5} has a full scan. Add a key in Settings for the rest.`, { ms: 4500 });
    return;
  }
  let crop = mn.tray.blob;
  try { crop = await cropBox(mn.tray.blob, item.box_2d); } catch {}
  if (mn.tray.sample) { mn.ask = null; mn.askAuto = true; }
  mnScan([crop], { demoId: item.demo_id || undefined, fromTray: true });
}

async function mnRestoreResult() {
  const L = mn.last;
  mnStopCamera();
  mnPushRoute('result');
  mnEl('pill').hidden = true;
  mnEl('hint').hidden = true;
  await mnShowStill(L.blob || L.a.thumb || '');
  mnEl('stage').classList.add('hashud');
  mn.overlay.clear();
  if (L.a.item_box) mn.overlay.reticle('locked', L.a.item_box);
  if (L.a.checks?.length) mn.overlay.checks(L.a.checks, (i) => { mn.sheet.focusCheck(i); mn.overlay.focusCheck(i); });
  if (L.a.item_box && L.a.value_mid != null) mn.overlay.priceTag(L.a.item_box, '≈ ' + uiMoney(L.a.value_mid, L.a.currency));
  mn.hud.reset();
  mn.hud.verdict(L.deal, L.a);
  mn.sheet.show(L.a, L.deal, { notes: L.a.notes || mn.notes, fromTray: L.fromTray && !!mn.tray, saved: L.saved || mn.store.has(L.a.id) });
  mnDockScanning(false);
  mnSetStatus(null);
}

function mnGoCamera(push = true) {
  mn.scan?.abort();
  mn.scan = null;
  mn.overlay.clear();
  mn.hud.hide();
  mn.sheet.hide();
  mnSetStatus(null);
  mnDockScanning(false);
  mnEl('pill').hidden = true;
  mnEl('hint').hidden = false;
  mnEl('hint').textContent = MN_HINT[mn.mode];
  mnBadge(mnIsDemo());
  if (mn.askAuto) { mn.ask = null; mn.askAuto = false; mnSyncAskField(); }
  if (push) mnPushRoute(mn.mode === 'tray' ? 'tray' : 'camera');
  mnDesktopIdle();
  mnStartStage();
}

function mnDesktopIdle() {
  const recent = mn.store ? mn.store.list().slice(0, 3) : [];
  const precise = mn.engine?.id === 'precise';
  mn.sheet.idle(`<div class="idle">
    <h2 class="idle-t">How Loupe works</h2>
    <ol class="steps">
      <li><b>Photograph one piece</b><span>Front first, then the back. Add the asking price if you know it.</span></li>
      <li><b>${precise ? 'Confirm the match' : 'Loupe reads it'}</b><span>${precise ? 'Pick the right catalogue entry. Prices are looked up only after you confirm.' : 'Identification, originality checks and condition, stage by stage.'}</span></li>
      <li><b>Get the verdict</b><span>BUY, NEGOTIATE or PASS, with the most you should pay and where the price comes from.</span></li>
    </ol>
    ${mnSamplesHtml('samples idle-samples')}
    ${recent.length ? `<div class="idle-recent"><h3>Recently saved</h3><ul>${recent.map((r) => `<li><button type="button" data-open="${esc(r.id)}">${r.thumb ? `<img src="${esc(r.thumb)}" alt="" width="44" height="44">` : '<span class="ph" aria-hidden="true"></span>'}<span><b>${esc(r.name || 'Unidentified piece')}</b><small>${esc(r.deal?.verdict ? ({ BUY: 'BUY', NEGOTIATE: 'NEGOTIATE', PASS: 'PASS', CANT_TELL: "CAN'T TELL" })[r.deal.verdict] : 'No verdict')}</small></span></button></li>`).join('')}</ul></div>` : ''}
    <p class="disc">Estimate, not an appraisal. Check sold listings before big buys.</p>
  </div>`);
}

/** Sample buttons anywhere (bench, dock, desktop panel). */
function mnSampleScan(id) {
  mnDismissFirstRun();
  mnSetMode('single');
  mn.ask = null; mn.askAuto = true;
  mnDemoScan(id);
}

/* ---------------- sheet events ---------------- */
function mnRecomputeShown() {
  const L = mn.last;
  if (!L) return;
  L.a.ask = mn.ask;
  L.deal = computeDeal(L.a, mn.settings.deal);
  L.a.deal = L.deal;
  mn.hud.verdict(L.deal, L.a);
  mn.sheet.show(L.a, L.deal, { notes: mn.notes, fromTray: L.fromTray, saved: L.saved });
}

function mnWireSheet(root) {
  root.addEventListener('loupe:ask', (e) => {
    mn.ask = e.detail.ask; mn.askAuto = false;
    mn.askCur = mn.last?.a?.currency || null; // typed next to the result's own currency symbol
    if (mn.last) mn.last.a.ask_converted = null;
    mnSyncAskField();
    mnRecomputeShown();
  });
  // v2.5: "Year: 2008 or 2003? Tap to confirm" chips in the result: re-price with the confirmed year (the photo reads
  // come back from the Worker cache, so this costs no new AI call).
  root.addEventListener('loupe:year', (e) => {
    const y = String(e.detail?.year || '');
    if (!/^\d{4}$/.test(y) || !mn.lastBlobs?.length) return;
    mnScan(mn.lastBlobs, { year: y });
  });
  root.addEventListener('loupe:notes', (e) => { mn.notes = e.detail.notes; mnEl('dockNotes').value = mn.notes; if (mn.last) mn.last.a.notes = mn.notes; });
  root.addEventListener('loupe:check', (e) => mn.overlay.focusCheck(e.detail.i));
  root.addEventListener('loupe:again', () => { mn.last = null; if (mn.askAuto) { mn.ask = null; mn.askAuto = false; mnSyncAskField(); } mnSetMode('single'); mnGoCamera(); });
  root.addEventListener('loupe:backtray', () => { if (!mn.tray) return; mnPushRoute('tray'); mnSetMode('tray'); mnShowTrayView(); });
  root.addEventListener('loupe:save', async (e) => {
    const L = mn.last; const btn = e.detail.button;
    if (!L) return;
    btn.disabled = true;
    try {
      let th = L.a.thumb || null;
      if (!th && L.blob) { try { th = await thumb(L.blob, 160); } catch {} }
      const row = await mn.store.save({ ...L.a, deal: L.deal, notes: mn.notes || L.a.notes || null }, th);
      L.a.id = row.id; L.saved = true;
      mn.sheet.setSaved(true);
      mnToast('Saved to collection');
    } catch (err) {
      btn.disabled = false;
      mnToast("Couldn't save. " + (err?.message === 'Storage is full' ? 'Browser storage is full.' : 'Try again.'));
    }
  });
  root.addEventListener('loupe:remove', async () => {
    const L = mn.last; if (!L) return;
    const row = mn.store.list().find((r) => r.id === L.a.id);
    try {
      await mn.store.remove(L.a.id);
      L.saved = false;
      mn.sheet.show(L.a, L.deal, { notes: mn.notes, fromTray: L.fromTray, saved: false });
      mnToast('Removed.', { action: 'Undo', ms: 5000, onAction: async () => {
        if (row) { const { thumb: th, ...rest } = row; await mn.store.save(rest, th); L.saved = true; if (mn.route === 'result') mn.sheet.show(L.a, L.deal, { notes: mn.notes, fromTray: L.fromTray, saved: true }); }
      } });
    } catch { mnToast("Couldn't remove it. Try again."); }
  });
  root.addEventListener('loupe:report', () => {
    const L = mn.last; if (!L) return;
    logFeedback(L.a.id, 'wrong_id: ' + (L.a.name || ''));
    mnToast('Thanks, noted for next time');
  });
  root.addEventListener('loupe:share', async () => {
    const L = mn.last; if (!L) return;
    const a = L.a, d = L.deal;
    const word = { BUY: 'BUY', NEGOTIATE: 'NEGOTIATE', PASS: 'PASS', CANT_TELL: "CAN'T TELL" }[d?.verdict] || 'No verdict yet';
    const text = `${a.name || 'Unidentified piece'}: ${word}.${d?.max_pay > 0 && a.ask != null ? ` Pay up to ${uiMoney(d.max_pay, a.currency)}.` : ''}${a.value_low != null ? ` Resale ≈ ${uiMoney(a.value_low, a.currency)}–${uiMoney(a.value_high, a.currency)}.` : ''} Estimate, not an appraisal. (Loupe)`;
    try {
      if (navigator.share) { await navigator.share({ title: 'Loupe verdict', text }); return; }
      await navigator.clipboard.writeText(text);
      mnToast('Verdict copied');
    } catch (err) { if (err?.name !== 'AbortError') mnToast("Couldn't share. Try again."); }
  });
}

async function mnShowTrayView() {
  if (!mn.tray) return;
  mnStopCamera();
  mn.hud.hide();
  mnEl('hint').hidden = true;
  mn.overlay.clear();
  await mnShowStill(mn.tray.blob);
  mnEl('stage').classList.add('tray');
  mnEl('stage').classList.remove('hashud');
  mnRenderTray();
}

/* ---------------- routing ---------------- */
let mnCollection = null;
function mnRoute() {
  const r = (location.hash || '#camera').slice(1) || 'camera';
  const prev = mn.route;
  mn.route = r;
  document.body.dataset.route = r === 'tray' ? 'camera' : (['camera', 'result', 'collection', 'settings'].includes(r) ? r : 'camera');
  document.body.dataset.view = r;
  mnEl('modeMenu').hidden = true;
  if (r !== 'camera' && r !== 'tray') mnStopCamera();

  if (r === 'collection' || r === 'settings') {
    mnStopCamera();
    if (prev !== r) mnEl('toasts').innerHTML = '';
    if (r === 'collection') {
      mnCollection?.destroy?.();
      mnCollection = renderCollection(mnEl('view-collection'), mn.store, { onOpen: mnOpenSaved });
    } else {
      renderSettings(mnEl('view-settings'), { currentEngine: mn.engine.id, onChange: mnSettingsChanged });
    }
    scrollTo(0, 0);
    const h = document.querySelector(`#view-${r} h1`);
    if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    return;
  }
  if (r === 'result') {
    if (mn.scan) return;
    if (mn.last) { mnRestoreResult(); return; }
    if (mnIsDemo()) { mnSetMode('single'); mnDemoScan(); return; }
    location.replace('#camera');
    return;
  }
  if (r === 'tray') {
    mnSetMode('tray');
    if (mn.tray) { mnShowTrayView(); return; }
    mnGoCamera(false);
    if (mnIsDemo() && prev !== 'tray') demoImageBlob('tray').then((b) => { if (mn.route === 'tray' && !mn.tray && !mn.scan) mnScanTray(b); });
    return;
  }
  // camera
  if (mn.mode === 'tray' && prev === 'tray') mnSetMode('single');
  mnGoCamera(false);
}

function mnOpenSaved(row) {
  mn.last = { a: { ...row }, deal: row.deal || computeDeal(row, mn.settings.deal), blob: null, fromTray: false, saved: true };
  if (row.ask != null) { mn.ask = row.ask; mn.askAuto = false; mnSyncAskField(); }
  mnRestoreResult();
}

function mnSettingsChanged(s) {
  const prevEngine = mn.engine?.id;
  mn.settings = s;
  mnApplyTheme();
  mnRefreshEngine();
  mnSyncAskField();
  if (prevEngine !== mn.engine.id) { mnDesktopIdle(); if (mn.camState !== 'live') mnLens(mn.camState); else mnFirstRun(); }
}

function mnUpdateCount() {
  const n = mn.store.list().length;
  const c = mnEl('colCount');
  c.hidden = !n;
  c.textContent = String(n);
  mnEl('colBtn').setAttribute('aria-label', `Collection, ${n} saved`);
}

/* ---------------- localhost preview of the precise flow ----------------
   ?preview=precise renders the picker and the catalogue result with the German 20 cent figures that
   research/wave2-P.md verified live (2004 D: G–XF €0.20, AU €0.50, UNC €0.80). Pictures are drawn
   placeholders, labelled as such. Never active outside localhost. */
function mnPreviewEngine() {
  const svg = (t, fill) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#2a1a1d"/><circle cx="60" cy="60" r="46" fill="${fill}" stroke="#8a6a1f" stroke-width="3"/><text x="60" y="66" font-family="Inter,sans-serif" font-size="16" font-weight="700" text-anchor="middle" fill="#2a1a05">${t}</text></svg>`);
  const cands = [
    { id: 1, title: '20 Euro Cents (1st map)', issuer: 'Germany, Federal Republic of', min_year: 2002, max_year: 2006, object_type: 'Standard circulation coin', score: 0.93, match: 'Strong match', url: 'https://en.numista.com/catalogue/pieces109.html', obverse_thumbnail: svg('20 c', '#d8b25a'), reverse_thumbnail: svg('Gate', '#d8b25a') },
    { id: 2, title: '50 Euro Cents (1st map)', issuer: 'Germany, Federal Republic of', min_year: 2002, max_year: 2006, object_type: 'Standard circulation coin', score: 0.88, match: 'Possible', url: 'https://en.numista.com/', obverse_thumbnail: svg('50 c', '#d8b25a'), reverse_thumbnail: svg('Gate', '#d8b25a') },
    { id: 3, title: '10 Euro Cents (1st map)', issuer: 'Germany, Federal Republic of', min_year: 2002, max_year: 2006, object_type: 'Standard circulation coin', score: 0.55, match: 'Weak match', url: 'https://en.numista.com/', obverse_thumbnail: svg('10 c', '#d8b25a'), reverse_thumbnail: null },
  ];
  return {
    id: 'precise', label: 'Precise (preview)',
    async appraise(blobs, opts, onStage) {
      if (MN_PARAMS.get('fail') === 'network') throw new LoupeError('cors');
      if (/^watch/.test(MN_PARAMS.get('item') || '')) return mnPreviewWatch(opts, onStage, MN_PARAMS.get('item') === 'watch-none');
      if (MN_PARAMS.get('item') === 'fr-year') return mnPreviewFrYear(blobs, opts, onStage);
      const pick = await opts.confirm(cands, { clues: { denomination: '20 euro cent', country: 'Germany', year: '2004' }, photo: blobs[0], hidden: false });
      const c = pick || null;
      const prices = ['g', 'vg', 'f', 'vf', 'xf'].map((g) => ({ grade: g, price: 0.2 })).concat([{ grade: 'au', price: 0.5 }, { grade: 'unc', price: 0.8 }]);
      const a = {
        id: 'preview-' + Date.now(), engine: 'precise', category: 'coin', currency: 'EUR', ask: opts.ask ?? null,
        name: c ? `${c.title}, ${c.issuer}, 2004` : 'Unidentified piece', origin: c?.issuer || 'Germany', year_or_period: '2004',
        confidence: c ? 'high' : 'low', confidence_pct: c ? 90 : 30, checks: [], condition_grade: 'Very Fine (VF)',
        value_low: c ? 0.2 : null, value_mid: c ? 0.2 : null, value_high: c ? 0.2 : null,
        summary: c ? 'Face value: €0.20. Everyday circulation coin, worth its face value. Check the year and mint mark for rare issues.' : 'You did not pick a catalogue match, so no price is shown. Try another photo of both sides.',
        negotiation_hint: c ? "Don't pay more than face value (€0.20)." : null,
        sources: c ? [{ title: 'Numista (preview)', url: c.url }] : [],
        price_basis: c ? 'face_value' : 'none',
        face_value: c ? { value: 0.2, currency: 'EUR' } : null,
        catalogue: c ? { title: c.title, issuer: c.issuer, url: c.url, obverse_thumbnail: c.obverse_thumbnail, reverse_thumbnail: c.reverse_thumbnail, composition: 'Nordic gold', issue: { year: 2004 }, grade: 'vf', checked_at: new Date().toISOString() } : null,
        grade_prices: c ? { currency: 'EUR', prices, grade: 'vf' } : null,
        comps: null, comps_status: 'not_configured',
      };
      onStage('identify', { name: a.name, origin: a.origin, year_or_period: a.year_or_period, currency: 'EUR' });
      onStage('resale', { value_low: a.value_low, value_mid: a.value_mid, value_high: a.value_high, currency: 'EUR' });
      return a;
    },
    scanTray() { throw new LoupeError('bad_output', 'Tray is not in the preview.'); },
  };
}

/* ?preview=precise&item=fr-year (v2.5): Mo's French 20c whose date reads 2008 or 2003. Same shape as the real engine's
   output (tools/smoke-precise.mjs case 4b): the year dialog first, then (if "Not sure") the result with year chips. */
async function mnPreviewFrYear(blobs, opts, onStage) {
  const y = opts.year || await opts.confirmYear({ options: ['2008', '2003'], zoom: blobs[0], confidence: 0.9 });
  const sure = !!y;
  const face = { value: 0.2, currency: 'EUR', text: '20 Euro Cents' };
  const fx = { from: 'EUR', to: 'USD', rate: 1.069, source: 'ECB (frankfurter.dev)', date: '2026-12-22' };
  const title = sure ? (+y >= 2007 ? '20 Euro Cents (2nd map)' : '20 Euro Cents (1st map)') : '20 Euro Cents';
  const a = {
    id: 'preview-fr-' + Date.now(), engine: 'precise', category: 'coin', currency: 'EUR', ask: opts.ask ?? null,
    name: `${title}, France${sure ? ', ' + y : ''}`, maker_or_issuer: 'France', origin: 'France', year_or_period: sure ? y : '2008 or 2003?',
    confidence: 'high', confidence_pct: 95, condition_grade: 'Extremely Fine (XF)', condition_pct: 80, item_box: [300, 380, 600, 700],
    checks: [{ label: 'Design', status: 'ok', note: 'Sower design as expected', box_2d: [300, 380, 600, 700] }, { label: 'Outline', status: 'ok', note: 'Spanish flower, 7 notches', box_2d: [305, 390, 610, 705] }],
    value_low: 0.2, value_mid: 0.2, value_high: 0.2, price_basis: 'face_value', face_value: face, fx,
    summary: `Face value: €0.20. Everyday circulation coin in a worn grade, worth its face value whatever the issue. Pay no more than face value.${sure ? '' : ' Same value for 2008 and 2003, so the unsure year doesn\'t change the price.'}`,
    negotiation_hint: 'Pay no more than face value (€0.20).',
    sources: [{ title: `Numista: ${title} (France)`, url: 'https://en.numista.com/6373' }],
    catalogue: { title, issuer: 'France', url: 'https://en.numista.com/6373', issue: sure ? { year: +y, mintage: 25500000 } : null, grade: 'xf', exact: true, checked_at: new Date().toISOString() },
    grade_prices: { currency: 'EUR', prices: [{ grade: 'vf', price: 0.2 }, { grade: 'unc', price: 0.25 }], grade: 'xf' },
    year_check: sure ? null : { options: ['2008', '2003'], same: true, confidence: 0.9 },
    fields: { year: sure ? { value: y, status: 'confirmed', confidence: 1 } : { value: null, status: 'unsure', confidence: 0.9, options: ['2008', '2003'] }, country: { value: 'France', status: 'read' }, denomination: { value: title, status: 'matched' } },
    comps: null, comps_status: 'not_configured',
  };
  onStage('identify', { name: a.name, origin: a.origin, year_or_period: a.year_or_period, currency: 'EUR', item_box: a.item_box });
  onStage('originality', { checks: a.checks });
  onStage('resale', { value_low: 0.2, value_mid: 0.2, value_high: 0.2, currency: 'EUR', item_box: a.item_box });
  return a;
}

/* ?preview=precise&item=watch (or watch-none): the v2.4 source line for a watch. Sample figures, labelled
   "Preview sample"; every link is a real Chrono24 / eBay / Catawiki SEARCH, never a made-up listing page. */
function mnPreviewWatch(opts, onStage, none) {
  const q = 'Ruhla Eurochron', e = encodeURIComponent(q);
  const links = [
    { title: `Chrono24 search: ${q}`, site: 'Chrono24', url: `https://www.chrono24.com/search/index.htm?query=${e}&dosearch=true`, kind: 'search' },
    { title: `eBay sold listings: ${q}`, site: 'eBay', url: `https://www.ebay.com/sch/i.html?_nkw=${e}&LH_Sold=1&LH_Complete=1`, kind: 'search' },
    { title: `Catawiki results: ${q}`, site: 'Catawiki', url: `https://www.catawiki.com/en/s?q=${e}`, kind: 'search' },
  ];
  const sample = [[95, 'sold', 'eBay', '2026-11', 1], [120, 'sold', 'Catawiki', '2026-10', 2], [140, 'sold', 'eBay', '2026-09', 1], [154, 'asking', 'Chrono24', '', 0], [165, 'asking', 'Chrono24', '', 0]]
    .map(([price, kind, site, date, li]) => ({ title: `Preview sample: ${q}`, site, url: links[li].url, price, currency: 'EUR', price_eur: price, kind, date, match: 'same' }));
  const now = new Date().toISOString();
  const market = none
    ? { status: 'none', n: 0, basis: 'none', basis_label: 'no live prices found', sources: [], search_links: links, provider: 'preview', checked_at: now }
    : { status: 'ok', n: 3, basis: 'sold', basis_label: '3 sold results', low: 108, mid: 120, high: 130, currency: 'EUR', sources: sample, search_links: links, provider: 'preview (sample figures)', checked_at: now };
  const a = {
    id: 'preview-w-' + Date.now(), engine: 'precise', category: 'watch', currency: 'EUR', ask: opts.ask ?? null,
    name: 'Ruhla Eurochron chronograph', maker_or_issuer: 'Ruhla', origin: 'Germany (GDR)', year_or_period: '1980s',
    confidence: 'medium', confidence_pct: 70, checks: [], condition_grade: 'Good',
    value_low: none ? null : 108, value_mid: none ? null : 120, value_high: none ? null : 130,
    summary: none ? 'No live prices found for this model on the web. Use the Chrono24 and eBay sold searches below to check it yourself.' : 'Based on 3 sold results found on the web (eBay, Catawiki). Each price links to its page.',
    sources: none ? [] : sample.map((x) => ({ title: `${x.site}: €${x.price} ${x.kind}`, url: x.url })),
    price_basis: none ? 'none' : 'market_sold', market, comps: null, comps_status: 'not_configured',
  };
  onStage('identify', { name: a.name, origin: a.origin, year_or_period: a.year_or_period, currency: 'EUR' });
  onStage('resale', { value_low: a.value_low, value_mid: a.value_mid, value_high: a.value_high, currency: 'EUR' });
  return a;
}

/* ---------------- boot ---------------- */
async function mnBoot() {
  mnApplyTheme();
  mnRefreshEngine();
  if (MN_PARAMS.get('preview') === 'precise' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) mn.engine = mnPreviewEngine();
  mnEl('setBtn').innerHTML = uiIcon('settings');
  mn.hud = createHud(mnEl('hud'));
  mn.hud.hide();
  mn.sheet = createSheet(mnEl('sheet'));
  mn.overlay = createOverlay(mnEl('frame'));
  mnWireSheet(mnEl('sheet'));
  mnWireSheet(mnEl('hud'));
  mnEl('hud').addEventListener('loupe:usedemo', () => {
    if (mn.route === 'tray') demoImageBlob('tray').then((b) => mnScanTray(b, { sample: true })); else mnSampleScan();
  });
  // sample thumbnails live on the bench, in the dock and in the desktop panel
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sample]');
    if (b) { mnSampleScan(b.dataset.sample); return; }
    const o = e.target.closest('#sheet [data-open]');
    if (o) { const row = mn.store.list().find((r) => r.id === o.dataset.open); if (row) mnOpenSaved(row); }
  });
  mnEl('hud').addEventListener('loupe:needask', () => {
    mn.sheet.snap('peek');
    setTimeout(() => document.querySelector('#sheet input[name=ask]')?.focus(), 320);
  });

  mn.store = await initStore();
  mn.store.onChange(() => { mnUpdateCount(); if (mn.route === 'camera') mnDesktopIdle(); });
  mnUpdateCount();

  // dock
  let migrated = false;
  try { migrated = !!localStorage.getItem(MN_KIND_MIGRATED); localStorage.setItem(MN_KIND_MIGRATED, '1'); } catch {}
  if (!migrated && mn.settings.kind === 'watch') mn.settings.kind = 'auto';
  mnSetKind(mn.settings.kind || 'auto');
  mnSyncAskField();
  mnEl('ask').addEventListener('input', (e) => { mn.ask = mnParseAsk(e.target.value); mn.askAuto = false; });
  mnEl('askField').addEventListener('click', (e) => { if (e.target.id !== 'ask') mnEl('ask').focus(); });
  mnEl('ask').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  mnEl('noteBtn').addEventListener('click', () => {
    const r = mnEl('noterow'); r.hidden = !r.hidden;
    mnEl('noteBtn').setAttribute('aria-expanded', String(!r.hidden));
    if (!r.hidden) mnEl('dockNotes').focus();
  });
  mnEl('dockNotes').addEventListener('input', (e) => { mn.notes = e.target.value; });
  mnEl('segSingle').addEventListener('click', () => { mnSetMode('single'); if (mn.route === 'tray') { mn.tray = null; mnPushRoute('camera'); mnGoCamera(false); } });
  mnEl('segTray').addEventListener('click', () => { mnSetMode('tray'); mnPushRoute('tray'); mnGoCamera(false); });
  mnEl('shutter').addEventListener('click', () => mnShutter());
  mnEl('cancelBtn').addEventListener('click', () => mnGoCamera());
  for (const id of ['galIn', 'capIn']) {
    mnEl(id).addEventListener('click', () => mnStopCamera()); // the picker / system camera takes over
    mnEl(id).addEventListener('cancel', mnResumeCamera);
  }
  addEventListener('focus', mnResumeCamera); // picker dismissed without a photo
  fileFallback(mnEl('galIn'), (files) => mnAddFiles(files, false));
  fileFallback(mnEl('capIn'), (files) => mnAddFiles(files, true));

  // mode menu
  const mb = mnEl('modeBtn'), mm = mnEl('modeMenu');
  const closeMenu = () => { mm.hidden = true; mb.setAttribute('aria-expanded', 'false'); };
  mb.addEventListener('click', () => {
    mm.hidden = !mm.hidden; mb.setAttribute('aria-expanded', String(!mm.hidden));
    if (!mm.hidden) mm.querySelector('[aria-checked=true]')?.focus();
  });
  mm.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { mnSetKind(b.dataset.kind); closeMenu(); mb.focus(); }));
  mm.addEventListener('keydown', (e) => {
    const items = [...mm.querySelectorAll('[data-kind]')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });
  document.addEventListener('click', (e) => { if (!mm.hidden && !e.target.closest('#modeMenu,#modeBtn')) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !mm.hidden) { closeMenu(); mb.focus(); } });

  document.querySelector('meta[name=version]')?.setAttribute('content', LOUPE_VERSION);
  const dockRO = new ResizeObserver(() => document.documentElement.style.setProperty('--dock-h', mnEl('dock').offsetHeight + 'px'));
  dockRO.observe(mnEl('dock'));
  const hudRO = new ResizeObserver(() => { if (!mnEl('hud').hidden) document.documentElement.style.setProperty('--hud-h', mnEl('hud').offsetHeight + 'px'); });
  hudRO.observe(mnEl('hud'));

  // a saved engine that lost its key
  const want = mn.settings.engine;
  if (want && want !== 'demo' && want !== 'claude' && mn.engine.id === 'demo' && MN_PARAMS.get('demo') !== '1') {
    const st = engineStatus(want);
    if (!st?.ready) mnToast('Add a key in Settings, or use the demo.', { action: 'Settings', onAction: () => { location.hash = '#settings'; }, ms: 6000 });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) mnStopCamera();
    else mnResumeCamera();
  });
  addEventListener('pagehide', mnStopCamera);
  addEventListener('hashchange', mnRoute);
  mnDesktopIdle();
  mnRoute();
}

mnBoot();
