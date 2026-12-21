// main.js (Builder A). Routing, state, dock, toasts, scan flow, stats timing, and computeDeal before hud.verdict.
// The only file that imports across areas (§8).
import { esc, fmt, shrink, thumb, cropBox, LoupeError } from './lib/util.js';
import { computeDeal } from './lib/deal.js';
import { loadSettings, saveSettings } from './lib/settings.js';
import { recordScan, logFeedback } from './lib/stats.js';
import { pickEngine, engineStatus } from './engine/index.js';
import { createDemoEngine, demoImageBlob, DEMO_ITEMS } from './engine/demo.js';
import { initStore } from './store.js';
import { canLiveCamera, startCamera, fileFallback } from './ui/camera.js';
import { createOverlay } from './ui/overlay.js';
import { createHud, uiIcon, uiMoney, uiVibrate } from './ui/hud.js';
import { createSheet, sheetCurSymbol } from './ui/sheet.js';
import { confirmCandidates } from './ui/confirm.js';
import { renderSettings } from './ui/settings.js';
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
  mnEl('demoBadge').hidden = mn.engine.id !== 'demo';
}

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

function mnLens(kind) {
  const w = mnEl('lenswrap');
  const isDemo = mn.engine?.id === 'demo';
  const camIcon = uiIcon('camera');
  let html;
  if (kind === 'lens-denied') {
    html = `<div class="lens" role="group" aria-label="Camera is off"><div class="lens-in">${uiIcon('camera-off')}
      <b>Camera is off for this site.</b>
      <p>Allow the camera in your browser's site settings, then reload.</p>
      <div class="row"><button type="button" class="btn brass sm" data-lens="photos">Choose photos</button><button type="button" class="btn sm" data-lens="demo">Try demo</button></div></div></div>`;
  } else if (kind === 'lens-artifact') {
    html = `<button type="button" class="lens" data-lens="capture"><span class="lens-in">${camIcon}<b>Tap to take a photo</b><p>Opens your camera on a phone</p></span></button>`;
  } else if (isDemo) {
    html = `<button type="button" class="lens" data-lens="demo"><span class="lens-in">${uiIcon('search')}<b>Tap to scan a sample</b><p>Demo, sample results. Or choose your own photos below.</p></span></button>`;
  } else {
    html = `<button type="button" class="lens" data-lens="photos"><span class="lens-in">${camIcon}<b>${kind === 'lens-nocam-found' ? 'No camera found.' : 'Choose photos'}</b><p>Up to 4 photos of one piece: front, back, details.</p></span></button>`;
  }
  w.innerHTML = html;
  w.hidden = false;
  w.querySelectorAll('[data-lens]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.lens;
    if (a === 'capture') mnEl('capIn').click();
    else if (a === 'photos') mnEl('galIn').click();
    else if (a === 'demo') mnTryDemo();
  }));
}

async function mnStartStage() {
  mnClearStill();
  if (MN_PARAMS.get('cam') === 'denied') { mn.camState = 'lens-denied'; mnLens(mn.camState); return; }
  if (TARGET === 'artifact') { mn.camState = 'lens-artifact'; mnLens(mn.camState); return; }
  if (!canLiveCamera()) { mn.camState = 'lens-nocam'; mnLens(mn.camState); return; }
  if (mn.cam) { mnEl('video').hidden = false; mnEl('lenswrap').hidden = true; return; }
  try {
    const v = mnEl('video');
    v.hidden = false;
    mnEl('lenswrap').hidden = true;
    mn.cam = await startCamera(v, { onError: mnCamError });
    mn.camState = 'live';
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
  mnEl('shutterCore').textContent = n ? String(n) : '';
  mnEl('shutter').setAttribute('aria-label', n ? `Scan ${n} photo${n > 1 ? 's' : ''}` : (mn.mode === 'tray' ? 'Scan tray' : 'Scan'));
}

async function mnAddFiles(files, scanNow) {
  for (const f of files) {
    if (mn.staged.length >= 4) { mnToast('Up to 4 photos per piece.'); break; }
    try {
      const blob = await shrink(f, 1400);
      mn.staged.push({ blob, url: URL.createObjectURL(blob) });
    } catch { mnToast("Couldn't read that image. Try another photo."); }
  }
  mnRenderThumbs();
  if (scanNow || mn.mode === 'tray') mnShutter();
}

function mnSetMode(m) {
  mn.mode = m;
  mnEl('segSingle').setAttribute('aria-pressed', String(m === 'single'));
  mnEl('segTray').setAttribute('aria-pressed', String(m === 'tray'));
  mnEl('hint').textContent = MN_HINT[m];
  mnShutterLabel();
}

function mnSetKind(k) {
  mn.settings.kind = k;
  saveSettings(mn.settings);
  mnEl('modeLabel').textContent = MN_KIND_LABEL[k] || 'Watch';
  document.querySelectorAll('#modeMenu [data-kind]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.kind === k)));
}

function mnSyncAskField() {
  mnEl('ask').value = mn.ask == null ? '' : String(mn.ask);
  mnEl('askCur').textContent = sheetCurSymbol(mn.settings.currency);
}

function mnDockScanning(on) {
  mnEl('dock').classList.toggle('scanning', on);
  mnEl('status').classList.toggle('scanning', on);
}

/* ---------------- scanning ---------------- */
function mnOpts(extra = {}) {
  const demo = mn.engine.id === 'demo';
  return {
    kind: mn.settings.kind || 'watch',
    currency: mn.settings.currency,
    market: mn.settings.market,
    notes: mn.notes,
    live: !!mn.settings.live,
    signal: mn.scan?.signal,
    ask: demo && (mn.ask == null || mn.askAuto) ? undefined : mn.ask,
    // precise engine: the user confirms the catalogue match before any price lookup
    confirm: (cands, ctx) => confirmCandidates(cands, { ...ctx, signal: extra.signal || mn.scan?.signal }),
    ...extra,
  };
}

// Demo mode only knows its sample pieces. Never pretend to identify the user's own photo.
function mnDemoOwnPhoto() {
  mnClearStaged();
  mnToast("Demo mode only shows sample pieces, it can't read your photo. Add a free key in Settings to scan your own item.", { action: 'Settings', onAction: () => { location.hash = '#settings'; }, ms: 8000 });
}

async function mnShutter() {
  if (mn.scan) return;
  const demo = mn.engine.id === 'demo';
  if (mn.mode === 'tray') {
    let blob = mn.staged[0]?.blob;
    if (!blob && mn.cam) { mnFlash(); blob = await mn.cam.capture(); }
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
  if (mn.cam) {
    mnFlash();
    try { const b = await mn.cam.capture(); return mnScan([await shrink(b, 1400)], {}); } catch { mnToast("Couldn't take the photo. Try again."); return; }
  }
  if (demo) return mnDemoScan();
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
  if (mn.engine.id !== 'demo') {
    mn.engine = createDemoEngine(mn.settings);
    mnEl('demoBadge').hidden = false;
  }
  mnDismissFirstRun();
  if (mn.mode === 'tray') return mnShutter();
  return mnDemoScan();
}

function mnDismissFirstRun() {
  mnEl('firstrun').hidden = true;
  mnEl('hint').textContent = MN_HINT[mn.mode];
  try { localStorage.setItem(MN_FIRSTRUN_KEY, '1'); } catch {}
}

function mnPushRoute(r) {
  if (location.hash !== '#' + r) history.pushState(null, '', '#' + r);
  mn.route = r;
  document.body.dataset.route = r === 'tray' ? 'camera' : r;
  document.body.dataset.view = r;
}

async function mnScan(blobs, { demoId, fromTray = false } = {}) {
  mn.scan?.abort();
  const ctrl = new AbortController();
  mn.scan = ctrl;
  if (mn.engine.id === 'demo' && !demoId) { mn.scan = null; return mnDemoOwnPhoto(); }
  mn.retry = () => mnScan(blobs, { demoId, fromTray });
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
  mn.hud.stage('start', mn.engine.id === 'demo' && (mn.ask == null || mn.askAuto) ? {} : { ask: mn.ask, currency: mn.settings.currency });
  mn.sheet.hide();
  if (matchMedia('(min-width: 960px)').matches) mn.sheet.idle(`<p class="muted">Working on it. The verdict lands here.</p>`);
  mnDockScanning(true);
  mnSetStatus(MN_STAGE_TEXT.start);

  const t0 = performance.now();
  let tFirst = null;
  try {
    const a = await mn.engine.appraise(blobs, mnOpts({ signal: ctrl.signal, demoId }), (stage, p) => {
      if (ctrl.signal.aborted || mn.scan !== ctrl) return;
      if (tFirst == null) tFirst = performance.now() - t0;
      mn.hud.stage(stage, p);
      if (stage === 'identify' && p.item_box) mn.overlay.reticle('locked', p.item_box);
      if (stage === 'originality') mn.overlay.checks(p.checks || [], (i) => { mn.sheet.focusCheck(i); mn.overlay.focusCheck(i); });
      if (stage === 'resale' && p.item_box && p.value_mid != null) mn.overlay.priceTag(p.item_box, '≈ ' + uiMoney(p.value_mid, p.currency));
      mnSetStatus(MN_STAGE_TEXT[stage]);
    });
    if (mn.scan !== ctrl) return;
    if (mn.engine.id === 'demo' && (mn.ask == null || mn.askAuto) && a.ask != null) { mn.ask = a.ask; mn.askAuto = true; mnSyncAskField(); }
    const deal = computeDeal(a, mn.settings.deal);
    a.deal = deal;
    a.notes = mn.notes || null;
    mn.last = { a, deal, blob: blobs[0], fromTray, saved: false, demoId };
    // fill any overlay pieces an engine without staged callbacks skipped
    if (a.item_box) mn.overlay.reticle('locked', a.item_box);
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
    mn.hud.error(e, () => mn.retry?.());
    if (e.code === 'no_key') mnToast('Add a key in Settings, or use the demo.', { action: 'Settings', onAction: () => { location.hash = '#settings'; } });
  } finally {
    if (mn.scan === ctrl) mn.scan = null;
  }
}

async function mnScanTray(blob) {
  mn.scan?.abort();
  const ctrl = new AbortController();
  mn.scan = ctrl;
  mn.retry = () => mnScanTray(blob);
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
    const tray = await mn.engine.scanTray(blob, mnOpts({ signal: ctrl.signal }));
    if (mn.scan !== ctrl) return;
    mn.tray = { tray, blob };
    mnRenderTray();
  } catch (err) {
    if (mn.scan !== ctrl) return;
    const e = err instanceof LoupeError ? err : new LoupeError(err?.code || 'network', err?.message);
    if (e.code === 'aborted') return;
    pill.innerHTML = '';
    pill.textContent = e.code === 'rate_limited' ? `Free limit reached. Try again in ${e.retryAfter || 40} s.` : (e.message || "Couldn't reach the engine. Check your connection.");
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
  const sum = tray.items.length ? (/^market scan/i.test(tray.summary) ? tray.summary : 'Market scan · ' + tray.summary) : 'No pieces found. Move closer and try again.';
  pill.textContent = sum;
  mn.overlay.reticle('idle');
  mn.overlay.tray(tray, mnPickTray);
  mn.sheet.showTray(tray, mnPickTray);
}

async function mnPickTray(item) {
  if (!item || !mn.tray) return;
  if (mn.engine.id === 'demo' && !item.demo_id) {
    const best = mn.tray.tray.items.find((x) => x.demo_id);
    mnToast(`In the demo only piece ${best?.label || 5} has a full scan. Add a key in Settings for the rest.`, { ms: 4500 });
    return;
  }
  let crop = mn.tray.blob;
  try { crop = await cropBox(mn.tray.blob, item.box_2d); } catch {}
  if (mn.engine.id === 'demo') { mn.ask = null; mn.askAuto = true; }
  mnScan([crop], { demoId: item.demo_id || undefined, fromTray: true });
}

async function mnRestoreResult() {
  const L = mn.last;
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
  if (push) mnPushRoute(mn.mode === 'tray' ? 'tray' : 'camera');
  mnDesktopIdle();
  mnStartStage();
}

function mnDesktopIdle() {
  mn.sheet.idle(`<div style="max-width:280px;margin:0 auto">
    <p class="sec-title" style="font-size:26px">The verdict lands here</p>
    <p class="muted" style="margin-top:8px">Scan one piece, add the asking price, and Loupe tells you BUY, NEGOTIATE or PASS, with the most you should pay.</p>
    <p class="disc" style="margin-top:16px">Estimate, not an appraisal. Check sold listings before big buys.</p></div>`);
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
    mn.ask = e.detail.ask; mn.askAuto = false; mnSyncAskField();
    mnRecomputeShown();
  });
  root.addEventListener('loupe:notes', (e) => { mn.notes = e.detail.notes; mnEl('dockNotes').value = mn.notes; if (mn.last) mn.last.a.notes = mn.notes; });
  root.addEventListener('loupe:check', (e) => mn.overlay.focusCheck(e.detail.i));
  root.addEventListener('loupe:again', () => { mn.last = null; if (mn.engine.id === 'demo' && mn.askAuto) { mn.ask = null; mnSyncAskField(); } mnSetMode('single'); mnGoCamera(); });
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
    const text = `${a.name || 'Unidentified piece'}: ${word}.${d?.max_pay != null ? ` Pay up to ${uiMoney(d.max_pay, a.currency)}.` : ''}${a.value_low != null ? ` Resale ≈ ${uiMoney(a.value_low, a.currency)}–${uiMoney(a.value_high, a.currency)}.` : ''} Estimate, not an appraisal. (Loupe)`;
    try {
      if (navigator.share) { await navigator.share({ title: 'Loupe verdict', text }); return; }
      await navigator.clipboard.writeText(text);
      mnToast('Verdict copied');
    } catch (err) { if (err?.name !== 'AbortError') mnToast("Couldn't share. Try again."); }
  });
}

async function mnShowTrayView() {
  if (!mn.tray) return;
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

  if (r === 'collection' || r === 'settings') {
    mnStopCamera();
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
    if (mn.engine.id === 'demo') { mnSetMode('single'); mnDemoScan(); return; }
    location.replace('#camera');
    return;
  }
  if (r === 'tray') {
    mnSetMode('tray');
    if (mn.tray) { mnShowTrayView(); return; }
    mnGoCamera(false);
    if (mn.engine.id === 'demo' && prev !== 'tray') demoImageBlob('tray').then((b) => { if (mn.route === 'tray' && !mn.tray && !mn.scan) mnScanTray(b); });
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
  if (prevEngine !== mn.engine.id && mn.route === 'camera') mnLens(mn.camState);
}

function mnUpdateCount() {
  const n = mn.store.list().length;
  const c = mnEl('colCount');
  c.hidden = !n;
  c.textContent = String(n);
  mnEl('colBtn').setAttribute('aria-label', `Collection, ${n} saved`);
}

/* ---------------- boot ---------------- */
async function mnBoot() {
  mnApplyTheme();
  mnRefreshEngine();
  mnEl('setBtn').innerHTML = uiIcon('settings');
  mn.hud = createHud(mnEl('hud'));
  mn.hud.hide();
  mn.sheet = createSheet(mnEl('sheet'));
  mn.overlay = createOverlay(mnEl('frame'));
  mnWireSheet(mnEl('sheet'));
  mnWireSheet(mnEl('hud'));
  mnEl('hud').addEventListener('loupe:usedemo', () => {
    mn.engine = createDemoEngine(mn.settings);
    mnEl('demoBadge').hidden = false;
    if (mn.route === 'tray') demoImageBlob('tray').then(mnScanTray); else mnDemoScan();
  });
  mnEl('hud').addEventListener('loupe:needask', () => {
    mn.sheet.snap('peek');
    setTimeout(() => document.querySelector('#sheet input[name=ask]')?.focus(), 320);
  });

  mn.store = await initStore();
  mn.store.onChange(mnUpdateCount);
  mnUpdateCount();

  // dock
  mnSetKind(mn.settings.kind || 'watch');
  mnSyncAskField();
  mnEl('ask').addEventListener('input', (e) => { mn.ask = mnParseAsk(e.target.value); mn.askAuto = false; });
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
  mnEl('tryDemo').addEventListener('click', () => mnTryDemo());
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

  // first run
  let seen = false;
  try { seen = !!localStorage.getItem(MN_FIRSTRUN_KEY); } catch {}
  if (!seen) {
    mnEl('hint').textContent = 'Point at one piece and tap. No key? Try the demo.';
    if (mn.engine.id !== 'demo') mnEl('firstrun').hidden = false;
  }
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
    else if ((mn.route === 'camera' || mn.route === 'tray') && !mn.tray && !mn.scan && mn.camState === 'live') mnStartStage();
  });
  addEventListener('hashchange', mnRoute);
  mnDesktopIdle();
  mnRoute();
}

mnBoot();
