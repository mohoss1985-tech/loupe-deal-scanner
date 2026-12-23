// main.js (Builder A). Routing, state, dock, toasts, scan flow, stats timing, and computeDeal before hud.verdict.
// The only file that imports across areas (§8).
import { esc, fmt, shrink, thumb, cropBox, LoupeError } from './lib/util.js';
import { computeDeal } from './lib/deal.js';
import { loadSettings, saveSettings } from './lib/settings.js';
import { recordScan, logFeedback } from './lib/stats.js';
import { pickEngine, engineStatus } from './engine/index.js';
import { createDemoEngine, demoImageBlob, DEMO_ITEMS } from './engine/demo.js';
import { newItem } from './lib/multi.js';
import { DEMO_IMG } from './assets/demo/images.js';
import { initStore } from './store.js';
import { canLiveCamera, startCamera, fileFallback } from './ui/camera.js';
import { createOverlay } from './ui/overlay.js';
import { uiIcon, uiMoney, uiVibrate, rangeText, VERDICT_META, titleParts } from './ui/hud.js';
import { createSheet, sheetCurSymbol, priceSourceLabel } from './ui/sheet.js';
import { createGroupList, groupBusy, groupBasis, groupRange, groupMid, groupTitle } from './ui/group.js';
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
const MN_KIND_LABEL = { watch: 'Watch', banknote: 'Banknote', coin: 'Coin', auto: 'Any item' };
const MN_HINT = 'One piece, or the whole table';
const MN_FIRSTRUN_KEY = 'loupe.firstrun.v1';
const MN_KIND_MIGRATED = 'loupe.kind.v21';      // v2.1: the item type defaults to "Not sure" (auto), not Watch
/** The bench samples (real demo pieces from engine/demo.js); 'tray' is several pieces in one photo. */
const MN_SAMPLES = [
  { id: 'tray', label: 'Six watches', full: 'six watches in one photo' },
  { id: 'ruhla', label: 'Ruhla watch', full: 'Ruhla Eurochron service watch' },
  { id: 'note', label: '$1 note', full: 'US $1 Silver Certificate 1957' },
  { id: 'coin', label: 'Morgan dollar', full: 'Morgan silver dollar 1921' },
];
const MN_PRECISE_OFFLINE = 'Precise engine offline right now. Try the demo, or Loupe inside Claude.';
const MN_PARAMS = new URLSearchParams(location.search);
const MN_REDUCED = matchMedia('(prefers-reduced-motion: reduce)');

const mn = {
  settings: loadSettings(),
  engine: null,
  store: null,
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
  scan: null,           // AbortController of the running scan
  last: null,           // {a, deal, blob, item (group item id or null), saved, demoId}
  group: null,          // several pieces in one photo, see mnOpenGroup
  list: null,           // the group list view (ui/group.js) while it is on screen
  focus: null,          // box the photo is framed on, 0-1000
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

function mnSetStatus(text) { mn.sheet.status(text); }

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
  mn.stillOf = blobOrUrl;
  const st = mnEl('stage');
  st.classList.toggle('noimg', !blobOrUrl);
  if (!blobOrUrl) { mnClearStill(); mnStopCamera(); mnEl('video').hidden = true; mnEl('lenswrap').hidden = true; return Promise.resolve(); }
  const url = typeof blobOrUrl === 'string' ? blobOrUrl : (mn.stillUrl = URL.createObjectURL(blobOrUrl));
  return new Promise((res) => {
    img.onload = () => {
      mnFit(false);
      res();
    };
    img.onerror = () => res();
    img.src = url;
    img.hidden = false;
    img.alt = 'Photo being checked';
    st.classList.add('still');
    mnStopCamera(); // photo taken: release the camera (iOS green dot) while a still is on screen
    mnEl('video').hidden = true;
    mnEl('lenswrap').hidden = true;
  });
}

function mnClearStill() {
  mn.stillOf = null;
  mnEl('stage').classList.remove('still', 'nobox');
  mn.focus = null;
  const img = mnEl('still');
  img.hidden = true;
  img.removeAttribute('src');
  mnEl('frame').removeAttribute('style');
}

/** Smallest box around all boxes, or null. */
function mnUnion(boxes) {
  const l = boxes.filter(Boolean);
  return l.length ? [Math.min(...l.map((b) => b[0])), Math.min(...l.map((b) => b[1])), Math.max(...l.map((b) => b[2])), Math.max(...l.map((b) => b[3]))] : null;
}

/** The free part of the stage: under the top bar, above the sheet (above the dock bar on desktop). */
function mnView() {
  const W = mnEl('stage').clientWidth, wide = matchMedia('(min-width: 960px)').matches;
  const top = mnEl('setBtn').getBoundingClientRect().bottom + 12;
  return { left: 0, top, right: W, bottom: wide ? innerHeight - 24 : Math.max(top + 120, mn.sheet.top - 8) };
}

/** Frames the photo like a loupe: the piece (or all the pieces) as large as the free space allows, never beyond the
 *  photo's edge. Without a focus box the whole photo shows. glide = move there (after the piece is found). */
function mnFit(glide = true) {
  const img = mnEl('still'), fr = mnEl('frame');
  const nw = img.naturalWidth, nh = img.naturalHeight;
  if (img.hidden || !nw || !nh) return;
  const v = mnView(), W = v.right, vw = W - 24, vh = v.bottom - v.top;
  const contain = Math.min(vw / nw, vh / nh, nw <= 200 ? 1.4 : Infinity); // a saved thumbnail is not blown up
  let sc = contain, cx = 0.5, cy = 0.5;
  if (mn.focus) {
    const [y0, x0, y1, x1] = mn.focus, pad = 1.16;
    const want = Math.min(vw / ((x1 - x0) / 1000 * nw * pad), vh / ((y1 - y0) / 1000 * nh * pad));
    sc = Math.min(Math.max(want, contain), contain * 4);
    if (nh * sc > vh && nh * sc < v.bottom) sc = Math.max(contain, vh / nh); // whole height or full bleed, never tucked half under the top bar
    cx = (x0 + x1) / 2000; cy = (y0 + y1) / 2000;
  }
  const w = nw * sc, h = nh * sc;
  const place = (size, a, b, c, edgeA, edgeB) => (size <= b - a || (size < W && b === W - 12) ? (a + b - size) / 2 : Math.min(edgeA, Math.max(edgeB - size, (a + b) / 2 - c * size)));
  const left = place(w, 12, W - 12, cx, w >= W ? 0 : 12, w >= W ? W : W - 12);
  const top = place(h, v.top, v.bottom, cy, h >= v.bottom ? 0 : v.top, v.bottom);
  fr.classList.toggle('glide', glide && !MN_REDUCED.matches);
  fr.classList.toggle('bleed', w >= W);
  Object.assign(fr.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` });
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
  let glyph = 'camera', title = 'One piece or the whole table', sub = 'One photo is enough. For a single piece, add the back for a surer answer.', act = 'photos', label = 'Choose photos', second = '';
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
    sub = mn.engine.id === 'claude' ? 'One photo is enough. Free inside Claude.' : sub;
  } else if (kind === 'lens-nocam-found') {
    title = 'No camera found'; sub = 'Choose a photo instead: one piece, or several at once.';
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
  } else if (live && !seen) {
    fr.innerHTML = `<p>No piece to hand?</p><div class="minisamples">${MN_SAMPLES.map((x) => `<button type="button" class="sample mini" data-sample="${x.id}" aria-label="Try a sample: ${esc(x.full)}"><img src="${DEMO_IMG[x.id] || ''}" alt="" width="44" height="44"></button>`).join('')}</div>`;
    fr.hidden = false;
  } else { fr.hidden = true; fr.innerHTML = ''; }
  mnEl('hint').textContent = live && mnIsDemo() ? 'Tap the shutter for a sample' : MN_HINT;
  mnShutterLabel();
}

/** The viewfinder is on only while there is something to frame: scan view, no scan running, no group on screen. */
function mnWantsCamera() { return !document.hidden && !mn.scan && (mn.route === 'camera' || (mn.route === 'tray' && !mn.group)); }

async function mnStartStage() {
  mnClearStill();
  mnEl('stage').classList.remove('noimg');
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
    if (gen !== mn.camGen || !mnWantsCamera()) {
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
    + `<p>${mn.staged.length < 4 ? (mn.staged.length === 1 ? 'Tap the shutter to scan. One piece? Add its back.' : `${mn.staged.length} photos of one piece. Tap to scan.`) : '4 photos, the most. Tap to scan.'}</p>`;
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
  mnEl('shutter').setAttribute('aria-label', n ? `Scan ${n} photo${n > 1 ? 's' : ''}` : sample ? 'Scan a sample' : 'Scan');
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
  if (scanNow) mnShutter(); else mnResumeCamera();
}

// back on the scan view with nothing running: bring the viewfinder back (idempotent)
function mnResumeCamera() {
  if (mnWantsCamera() && !mn.cam && mn.camState === 'live') mnStartStage();
}

function mnSetKind(k) {
  mn.settings.kind = k;
  saveSettings(mn.settings);
  mnEl('modeLabel').textContent = MN_KIND_LABEL[k] || 'Any item';
  document.querySelectorAll('#modeMenu [data-kind]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.kind === k)));
}

function mnSyncAskField() {
  if (mn.ask == null) mn.askCur = null;
  mnEl('ask').value = mn.ask == null ? '' : String(mn.ask);
  mnEl('askCur').textContent = sheetCurSymbol(mn.askCur || mn.settings.currency);
}

/** The bar under the thumb. It never leaves: every view ends in the next photo or the way back. */
function mnBar(view) {
  const b = mnEl('actbar');
  const g = mn.group, L = mn.last;
  const btn = (act, label, icon, cls = '', extra = '') => `<button type="button" class="btn ${cls}" data-bar="${act}"${extra}>${icon ? uiIcon(icon, 'b') : ''}${label ? `<span>${esc(label)}</span>` : ''}</button>`;
  let h = '';
  if (view === 'scan') h = btn('cancel', 'Cancel', 'x', 'grow');
  else if (view === 'error') h = btn('new', 'New photo', 'camera', 'grow');
  else if (view === 'result') {
    const save = L?.saved ? btn('remove', 'Saved', 'check', 'on', ' aria-label="Saved. Tap to remove from the collection"') : btn('save', 'Save', 'bookmark');
    h = `${btn('share', '', 'share', 'icon', ' aria-label="Share verdict"')}${save}${L?.item && g ? btn('back', `All ${g.items.length} pieces`, 'chevron-left', 'pri grow') : btn('new', 'New photo', 'camera', 'pri grow')}`;
  } else if (view === 'group') {
    const rest = g.items.filter((x) => x.status === 'waiting' || x.status === 'error').length;
    h = `${g.running ? btn('stop', 'Stop', 'x') : rest > 1 ? btn('rest', `Check the other ${rest}`, 'search') : ''}${btn('new', 'New photo', 'camera', 'pri grow')}`;
  }
  if (b.dataset.html !== h) {
    const had = b.contains(document.activeElement) ? document.activeElement.dataset.bar : null;
    b.dataset.html = h; b.innerHTML = h;
    if (had) (b.querySelector(`[data-bar="${had}"]`) || b.querySelector('button'))?.focus({ preventScroll: true });
  }
  b.hidden = !h;
  document.body.dataset.bar = h ? view : '';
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
  if (mn.scan || mnShutter.busy) return;
  const demo = mnIsDemo();
  if (mn.staged.length) {
    const blobs = mn.staged.map((x) => x.blob);
    mnClearStaged(false);
    return blobs.length > 1 ? mnScan(blobs, {}) : mnScanAuto(blobs[0]); // 2+ photos are always one piece
  }
  if (demo) return mnDemoScan();
  if (mn.cam) {
    mnFlash();
    mnShutter.busy = true;
    try { const b = await mn.cam.capture(); return mnScanAuto(await shrink(b, 2560)); }
    catch { mnToast("Couldn't take the photo. Try again."); return; }
    finally { mnShutter.busy = false; }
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

/** One shutter tap for everything: the engine says whether the photo holds one piece or several.
 *  One -> today's flow, on the same screen. Several -> the group opens as soon as the boxes are known and fills in. */
async function mnScanAuto(blob, { sample = mnIsDemo() } = {}) {
  mnCloseGroup();
  mn.scan?.abort();
  const ctrl = new AbortController();
  mn.scan = ctrl;
  mnStopCamera(); // the frame is captured; the camera is no longer needed
  const eng = sample ? mnDemo() : mn.engine;
  if (typeof eng.scanAuto !== 'function') { mn.scan = null; return mnScan([blob], {}); }
  mn.last = null;
  mnBadge(sample);
  mn.retry = () => mnScanAuto(blob, { sample });
  mnDismissFirstRun();
  mnPushRoute('result');
  mnScanView('Looking at your photo');
  mnSetStatus('Finding every piece…');
  await mnShowStill(blob);
  mn.overlay.clear();
  mn.overlay.reticle('scanning');
  const t0 = performance.now();
  let tFirst = null, g = null;
  const onItems = (items) => {
    if (ctrl.signal.aborted || !items?.length) return;
    if (!g) { tFirst = performance.now() - t0; g = mnOpenGroup({ blob, items, eng, sample, ctrl }); } else mnGroupItems(g, items);
  };
  try {
    const r = await eng.scanAuto(blob, mnOpts({ signal: ctrl.signal, ask: undefined, onItems }, sample));
    if (ctrl.signal.aborted) return;
    if (r.mode === 'multi') {
      if (!g) g = mnOpenGroup({ blob, items: r.items, eng, sample, ctrl });
      g.more = r.more || 0;
      mnGroupItems(g, r.items, true);
      recordScan({ t_first: tFirst, t_verdict: performance.now() - t0, verdict: null, priced: false });
      return;
    }
    if (g) mnCloseGroup(); // the other boxes turned out to be nothing
    if (mn.scan === ctrl) mn.scan = null;
    return mnScan([blob], { seed: r.items?.[0]?.seed, cont: true });
  } catch (err) {
    if (ctrl.signal.aborted || err?.code === 'aborted') return;
    if (g) { mnGroupDone(g); mnToast('The scan stopped early. Tap a piece to try it again.'); return; }
    mn.scan = null;
    mnShowError(err, eng);
  } finally { if (mn.scan === ctrl) mn.scan = null; }
}

/** The empty ticket under the photo while an engine works. */
function mnScanView(text) {
  mn.list = null;
  mn.focus = null;
  mnEl('pill').hidden = true;
  mnEl('hint').hidden = true;
  mnEl('stage').classList.remove('nobox');
  mn.sheet.scanning(text);
  mnBar('scan');
}

function mnShowError(err, eng) {
  const e = err instanceof LoupeError ? err : Object.assign(new LoupeError(err?.code || 'network', err?.message), err?.retryAfter ? { retryAfter: err.retryAfter } : {});
  if (mnPreciseDown(eng, e)) e.uiText = MN_PRECISE_OFFLINE;
  mn.overlay.reticle('idle');
  mn.sheet.error(e, () => mn.retry?.());
  mnBar('error');
  mnFit();
}

async function mnScan(blobs, { demoId, seed, year = null, cont = false } = {}) {
  mn.scan?.abort();
  const ctrl = new AbortController();
  mn.scan = ctrl;
  mnStopCamera(); // the frame is captured; the camera is no longer needed
  if (mnIsDemo() && !demoId) { mn.scan = null; return mnDemoOwnPhoto(); }
  const eng = demoId ? mnDemo() : mn.engine;
  const sample = eng.id === 'demo';
  mnCloseGroup();
  // a sample's asking price never leaks into a real scan (audit P1-2)
  if (!sample && mn.askAuto) { mn.ask = null; mn.askAuto = false; mnSyncAskField(); }
  mnBadge(sample);
  mn.retry = () => mnScan(blobs, { demoId, seed, year });
  mn.lastBlobs = blobs;
  mnDismissFirstRun();
  mnPushRoute('result');
  mnScanView('Reading the piece');
  mnSetStatus(MN_STAGE_TEXT.start);
  if (!cont) await mnShowStill(blobs[0]);
  mn.overlay.clear();
  mn.overlay.reticle('scanning');

  const t0 = performance.now();
  let tFirst = null;
  try {
    const a = await eng.appraise(blobs, mnOpts({ signal: ctrl.signal, demoId, year, seed }, sample), (stage, p) => {
      if (ctrl.signal.aborted || mn.scan !== ctrl) return;
      if (tFirst == null) tFirst = performance.now() - t0;
      mn.sheet.stage(p);
      if (stage === 'identify' && p.item_box) { mnFocusOn(p); mn.overlay.reticle('locked', p.item_box); }
      if (stage === 'originality') { mnFocusOn(p); mn.overlay.checks(p.checks || [], mnPickCheck); }
      mnSetStatus(MN_STAGE_TEXT[stage]);
    });
    if (mn.scan !== ctrl) return;
    if (sample && (mn.ask == null || mn.askAuto) && a.ask != null) { mn.ask = a.ask; mn.askAuto = true; mnSyncAskField(); }
    const deal = computeDeal(a, mn.settings.deal);
    a.deal = deal;
    a.notes = mn.notes || null;
    mn.last = { a, deal, blob: blobs[0], item: null, saved: false, demoId, canSplit: !sample && blobs.length === 1 && typeof eng.scanTray === 'function' };
    mnPaintPins(a);
    mnShowResult();
    if (deal.verdict) mnHaptic([8, 40, 8]);
    recordScan({ t_first: tFirst, t_verdict: performance.now() - t0, verdict: deal.verdict, priced: a.ask != null });
  } catch (err) {
    if (mn.scan !== ctrl) return;
    if (err?.code === 'aborted') { mn.scan = null; mnGoCamera(); return; } // Retake in a dialog: back to the viewfinder
    mnShowError(err, eng);
  } finally {
    if (mn.scan === ctrl) mn.scan = null;
  }
}

const mnPickCheck = (i) => { mn.sheet.focusCheck(i); mn.overlay.focusCheck(i); };

/** The piece and everything marked on it, framed together. */
function mnFocusOn(a) {
  const f = mnUnion([a.item_box, ...(a.checks || []).map((c) => c.box_2d)]);
  if (f) { mn.focus = f; mnFit(); }
}

function mnPaintPins(a) {
  mnFocusOn(a);
  mnEl('stage').classList.toggle('nobox', !a.item_box);
  mn.overlay.reticle(a.item_box ? 'locked' : 'idle', a.item_box || undefined);
  mn.overlay.settle(); // never leave the scan line sweeping
  mn.overlay.checks(a.checks || [], mnPickCheck);
}

function mnShowResult() {
  const L = mn.last;
  mn.list = null;
  mn.sheet.show(L.a, L.deal, { notes: L.a.notes || mn.notes, canSplit: L.canSplit });
  mnBar('result');
  mnFit();
}

/* ---------------- several pieces in one photo ----------------
   mn.group = {blob, items, more, eng, sample, ctrl, running, sort, userSort, sel, asks, each, urls, own, jobs, scroll} */
function mnOpenGroup({ blob, items, eng, sample, ctrl, running = true, more = 0 }) {
  const g = mn.group = { blob, items: [], more, eng, sample, ctrl, running, sort: running ? 'photo' : 'value', userSort: false, sel: null, asks: {}, urls: new Map(), crops: new Map(), own: new Map(), jobs: new Set(), scroll: 0,
    each: mn.ask != null && !mn.askAuto ? mn.ask : null };
  if (mn.scan === ctrl) mn.scan = null; // the group runs on its own: opening a piece must not stop the others
  mnGroupItems(g, items);
  if (['collection', 'settings'].includes(mn.route)) return g; // never pull the user out of a page: the camera offers the way back
  mnPushRoute('tray');
  mnShowGroup();
  return g;
}

function mnCloseGroup() {
  const g = mn.group;
  if (!g) return;
  mn.group = null;
  mn.list = null;
  g.ctrl?.abort();
  g.jobs.forEach((c) => c.abort());
  g.urls.forEach((u) => URL.revokeObjectURL(u));
}

/** New state from the engine. A piece the user ran by hand keeps its own, newer state. */
function mnGroupItems(g, items, done = false) {
  if (mn.group !== g) return;
  g.items = items.map((x) => (g.own.has(x.id) ? { ...g.own.get(x.id), label: x.label } : x));
  for (const it of g.items) if (it.crop && g.crops.get(it.id) !== it.crop) {
    if (g.urls.has(it.id)) URL.revokeObjectURL(g.urls.get(it.id));
    g.crops.set(it.id, it.crop);
    g.urls.set(it.id, URL.createObjectURL(it.crop));
  }
  if (done) mnGroupDone(g); else mnPaintGroup();
}

/** Everything is in: only now the list sorts itself by value, so rows never move under a finger while they fill. */
function mnGroupDone(g) {
  if (mn.group !== g) return;
  g.running = false;
  g.items = g.items.map((x) => (groupBusy(x) && !g.own.has(x.id) ? { ...x, status: 'waiting', wait: x.analysis ? 'price' : 'read', message: 'Not finished yet.' } : x));
  if (!g.userSort && !document.activeElement?.closest?.('.gr-list') && g.items.some((x) => x.value)) g.sort = 'value';
  mnPaintGroup();
}

const mnGroupDeal = (g, it) => (g.asks[it.id] != null && it.analysis && it.value ? computeDeal({ ...it.analysis, ask: g.asks[it.id] }, mn.settings.deal) : null);

function mnPaintGroup() {
  const g = mn.group;
  if (!g || mn.route !== 'tray' || !mn.list) return;
  const deals = {};
  g.items.forEach((it) => { const d = mnGroupDeal(g, it); if (d) deals[it.id] = d; });
  const eachOn = g.each != null && !g.running && g.items.some((x) => x.value), eachCan = eachOn && g.items.some((x) => x.value?.currency === mn.settings.currency);
  mn.list.update({ ...g, deals, each: eachOn ? { can: eachCan, text: eachCan ? `You typed ${uiMoney(g.each, mn.settings.currency)}. Is that the price of each piece?` : `You typed ${uiMoney(g.each, mn.settings.currency)}, but these prices are in another currency. Type the asking price next to each piece.` } : null });
  mn.overlay.items(g.items.map((it) => {
    const v = it.value, d = deals[it.id]?.verdict, range = groupRange(v);
    const state = { unsure: 'not sure', waiting: 'not checked yet', error: 'did not work', done: 'no price found' }[it.status] || 'being read';
    return { id: it.id, label: it.label, box_2d: it.box_2d, status: it.status, mid: groupMid(it), tone: d ? 'v-' + d : v ? 'priced' : '',
      text: d ? VERDICT_META[d].word : range || { unsure: '?', error: '!' }[it.status] || '',
      aria: `Piece ${it.label}: ${groupTitle(it)}, ${v ? `${range}, ${groupBasis(v).toLowerCase()}` : state}${d ? `, ${VERDICT_META[d].word}` : ''}` };
  }), { sel: g.sel, view: mnView(), onPick: mnPickPiece });
  mnBar('group');
}

async function mnShowGroup() {
  const g = mn.group;
  if (!g) return;
  mnStopCamera();
  mnBadge(g.sample);
  mnEl('hint').hidden = true;
  mnEl('pill').hidden = true;
  mn.list = createGroupList(mn.sheet.host('group'), {
    onAct: mnGroupAct,
    onSelect: (id) => { g.sel = id; mn.list?.select(id, false); mn.overlay.select(id); },
    onAsk: (id, v) => { if (v == null) delete g.asks[id]; else g.asks[id] = v; mnPaintGroup(); },
    onSort: (by) => { g.sort = by; g.userSort = true; mnPaintGroup(); },
    symbol: sheetCurSymbol,
  });
  mn.overlay.clear();
  mn.focus = mnUnion(g.items.map((x) => x.box_2d));
  if (mn.stillOf !== g.blob) await mnShowStill(g.blob);
  if (mn.group !== g || mn.route !== 'tray') return;
  const im = mnEl('still'), v = mnView(), f = mn.focus; // a wide photo leaves more room for the list
  if (f && im.naturalWidth) mn.sheet.room = v.top + 20 + Math.max(im.naturalHeight / im.naturalWidth * (v.right - 24), (f[2] - f[0]) * im.naturalHeight / ((f[3] - f[1]) * im.naturalWidth) * (v.right - 24));
  mnFit();
  mnPaintGroup();
  mn.sheet.scroll = g.scroll;
  if (g.sel) mn.list.focusRow(g.sel); else document.querySelector('.gr-title')?.focus({ preventScroll: true });
}

/** First tap on the photo finds the row, a second tap opens it: on a full table a wrong tap costs nothing. */
function mnPickPiece(id) {
  const g = mn.group, it = g?.items.find((x) => x.id === id);
  if (!it) return;
  if (g.sel === id && it.analysis) { mnOpenPiece(id); return; }
  g.sel = id;
  mn.overlay.select(id);
  mn.list?.select(id);
}

function mnGroupAct(kind, id) {
  const g = mn.group;
  if (!g) return;
  if (id) g.sel = id;
  if (kind === 'open') mnOpenPiece(id);
  else if (kind === 'closer') mnCloser(id);
  else if (kind === 'run' || kind === 'settle') mnRunPiece(id);
  else if (kind === 'one') { const { blob, sample } = g; if (sample) mnDemoOne(); else mnScan([blob], {}); }
  else if (kind === 'each' || kind === 'noeach') {
    if (kind === 'each') g.items.forEach((x) => { if (x.value?.currency === mn.settings.currency) g.asks[x.id] = g.each; });
    g.each = null;
    mnShowGroupAsks();
  }
}
const mnDemoOne = () => mnToast('This is a sample photo. With your own photo Loupe reads it as one piece.');
/** The price fields are filled from state only when a row is painted: rebuild the list once. */
function mnShowGroupAsks() { const y = mn.sheet.scroll; mn.group.scroll = y; mnShowGroup(); }

function mnOpenPiece(id) {
  const g = mn.group, it = g?.items.find((x) => x.id === id);
  if (!it?.analysis) return;
  if (mn.route === 'tray') g.scroll = mn.sheet.scroll;
  g.sel = id;
  const a = it.analysis;
  a.ask = g.asks[id] ?? null;
  const deal = computeDeal(a, mn.settings.deal);
  mn.last = { a, deal, blob: it.crop || g.blob, item: id, saved: mn.store.has(a.id) };
  mnRestoreResult();
}

/** One piece on demand: a waiting one, a retry, a choice between matches, a confirmed year or a closer photo. */
async function mnRunPiece(id, extra = {}) {
  const g = mn.group, it = g?.items.find((x) => x.id === id);
  if (!it || typeof g.eng.scanItem !== 'function') return;
  const ctrl = new AbortController();
  g.jobs.add(ctrl);
  const put = (x) => { if (mn.group !== g) return; g.own.set(id, x); mnGroupItems(g, g.items); };
  put({ ...it, status: it.analysis && !extra.photo ? 'pricing' : 'reading', message: null });
  try {
    put(await g.eng.scanItem(it, mnOpts({ signal: ctrl.signal, ask: g.asks[id], ask_currency: it.value?.currency || mn.settings.currency, onItem: put, ...extra }, g.sample)));
  } catch { put(it); } // cancelled (Retake in a dialog): the piece is as it was
  finally { g.jobs.delete(ctrl); }
  if (mn.group === g && mn.route === 'result' && mn.last?.item === id) mnOpenPiece(id);
}

async function mnRunRest() {
  const g = mn.group;
  if (!g || g.running) return;
  const ctrl = new AbortController();
  g.ctrl = ctrl; g.running = true; g.own.clear();
  mnPaintGroup();
  try {
    const r = typeof g.eng.scanItems === 'function' ? await g.eng.scanItems(g.items, mnOpts({ signal: ctrl.signal, ask: undefined, onItems: (x) => { if (!ctrl.signal.aborted) mnGroupItems(g, x); } }, g.sample)) : null;
    if (r && !ctrl.signal.aborted) mnGroupItems(g, r);
  } catch (err) { if (err?.code !== 'aborted') mnToast('Some pieces did not work. Tap one to try again.'); }
  finally { if (!ctrl.signal.aborted) mnGroupDone(g); }
}

/** "Take a closer photo": the system camera, then the new photo replaces the crop of that piece only. */
function mnCloser(id) {
  if (mn.group.sample) { mnToast('This is a sample. On your own photos this opens the camera for that one piece.'); return; }
  mn.closeFor = id;
  mnEl('closeIn').click();
}
async function mnCloserPhoto(files) {
  const id = mn.closeFor;
  mn.closeFor = null;
  if (!id || !files[0] || !mn.group) return;
  let photo;
  try { photo = await shrink(files[0], 2560); } catch { mnToast("Couldn't read that image. Try another photo."); return; }
  mnRunPiece(id, { photo });
}

/** "Several pieces in this photo?": when Loupe took a table for one piece. Lists what it sees; each one is read on a tap. */
async function mnScanTray(blob) {
  const eng = mn.engine;
  const ctrl = new AbortController();
  mn.scan?.abort(); mn.scan = ctrl;
  mnStopCamera();
  mn.retry = () => mnScanTray(blob);
  mnScanView('Looking for every piece');
  await mnShowStill(blob);
  mn.overlay.clear();
  mn.overlay.reticle('scanning');
  try {
    const tray = await eng.scanTray(blob, mnOpts({ signal: ctrl.signal, ask: undefined }, false));
    if (mn.scan !== ctrl) return;
    if (tray.items.length < 2) { mnToast('Only one piece found in this photo.'); mn.scan = null; if (mn.last) mnRestoreResult(); else mnGoCamera(); return; }
    const kind = mn.settings.kind !== 'auto' ? mn.settings.kind : 'unknown';
    const items = tray.items.slice(0, 20).map((t, i) => ({ ...newItem({ kind, box_2d: t.box_2d }, i), name: t.guess, status: 'waiting', wait: 'read', message: 'Name from a quick look. Not read yet.' }));
    for (const it of items) { try { it.crop = await cropBox(blob, it.box_2d, { pad: 0.08, max: 1024 }); } catch {} }
    if (mn.scan !== ctrl) return;
    mnOpenGroup({ blob, items, eng, sample: false, ctrl, running: false, more: Math.max(0, tray.items.length - 20) });
  } catch (err) { if (mn.scan === ctrl && err?.code !== 'aborted') mnShowError(err, eng); }
  finally { if (mn.scan === ctrl) mn.scan = null; }
}

async function mnRestoreResult() {
  const L = mn.last;
  mnStopCamera();
  mnPushRoute('result');
  mnEl('hint').hidden = true;
  mnEl('pill').hidden = true;
  mn.list = null;
  mn.focus = null;
  mn.overlay.clear();
  mnShowResult();
  if (!L.blob && !L.a.thumb) mn.sheet.snap('full'); // nothing to look at: give the room to the facts
  await mnShowStill(L.blob || L.a.thumb || '');
  if (mn.last !== L || mn.route !== 'result') return;
  if (L.blob) mnPaintPins(L.a);
}

function mnGoCamera(push = true) {
  mn.scan?.abort();
  mn.scan = null;
  mn.list = null;
  mn.overlay.clear();
  mn.sheet.hide();
  mnBar('');
  mnEl('hint').hidden = false;
  mnEl('hint').textContent = MN_HINT;
  // the last group stays one tap away until the next photo
  const p = mnEl('pill'), g = mn.group;
  p.hidden = !g;
  if (g) p.innerHTML = `${uiIcon('chevron-left', 'b')}<span>Back to the ${g.items.length} pieces</span>`;
  mnBadge(mnIsDemo());
  if (mn.askAuto) { mn.ask = null; mn.askAuto = false; mnSyncAskField(); }
  if (push) mnPushRoute('camera');
  mnDesktopIdle();
  mnStartStage();
}

function mnDesktopIdle() {
  const recent = mn.store ? mn.store.list().slice(0, 3) : [];
  const precise = mn.engine?.id === 'precise';
  mn.sheet.idle(`<div class="idle">
    <h2 class="idle-t">How Loupe works</h2>
    <ol class="steps">
      <li><b>Take one photo</b><span>One piece or the whole table. Loupe numbers every piece it sees.</span></li>
      <li><b>${precise ? 'Confirm the match' : 'Loupe reads it'}</b><span>${precise ? 'Pick the right catalogue entry. Prices are looked up only after you confirm.' : 'Identification, originality checks and condition, stage by stage.'}</span></li>
      <li><b>Get the verdict</b><span>BUY, NEGOTIATE or PASS, with the most you should pay and where the price comes from.</span></li>
    </ol>
    ${mnSamplesHtml('samples idle-samples')}
    ${recent.length ? `<div class="idle-recent"><h3>Recently saved</h3><ul>${recent.map((r) => `<li><button type="button" data-open="${esc(r.id)}">${r.thumb ? `<img src="${esc(r.thumb)}" alt="" width="44" height="44">` : '<span class="ph" aria-hidden="true"></span>'}<span><b>${esc(titleParts(r).title)}</b><small>${esc([r.deal?.verdict ? VERDICT_META[r.deal.verdict]?.word : '', r.value_low != null ? rangeText(r.value_low, r.value_high, r.currency) : 'No price found'].filter(Boolean).join(', '))}</small></span></button></li>`).join('')}</ul></div>` : ''}
    <p class="disc">Estimate, not an appraisal. Check sold listings before big buys.</p>
  </div>`);
}

/** Sample buttons anywhere (bench, dock, desktop panel). */
function mnSampleScan(id) {
  mnDismissFirstRun();
  mn.ask = null; mn.askAuto = true;
  if (id === 'tray') return demoImageBlob('tray').then((b) => mnScanAuto(b, { sample: true }));
  return mnDemoScan(id);
}

/* ---------------- sheet events ---------------- */
function mnWireSheet(root) {
  root.addEventListener('loupe:ask', (e) => {
    const L = mn.last;
    if (!L) return;
    const ask = L.a.ask = e.detail.ask;
    L.a.ask_converted = null;
    if (L.item) { if (mn.group) mn.group.asks[L.item] = ask; } else {
      mn.ask = ask; mn.askAuto = false;
      mn.askCur = L.a.currency || null; // typed next to the result's own currency symbol
      mnSyncAskField();
    }
    L.deal = L.a.deal = computeDeal(L.a, mn.settings.deal);
    mnShowResult();
    if (L.deal.verdict) mnHaptic([8, 40, 8]);
  });
  // v2.5: "2008 or 2003? Tap" chips in the result: re-price with the confirmed year (the photo reads come back from the
  // Worker cache, so this costs no new AI call). In a group only that piece is priced again.
  root.addEventListener('loupe:year', (e) => {
    const y = String(e.detail?.year || '');
    if (!/^\d{4}$/.test(y)) return;
    if (mn.last?.item) { mnToast(`Checking ${y}…`); mnRunPiece(mn.last.item, { year: y }); return; }
    if (mn.lastBlobs?.length) mnScan(mn.lastBlobs, { year: y });
  });
  root.addEventListener('loupe:notes', (e) => { mn.notes = e.detail.notes; mnEl('dockNotes').value = mn.notes; if (mn.last) mn.last.a.notes = mn.notes; });
  root.addEventListener('loupe:check', (e) => mn.overlay.focusCheck(e.detail.i));
  root.addEventListener('loupe:usedemo', () => mnSampleScan());
  root.addEventListener('loupe:split', () => { if (mn.last?.blob) mnScanTray(mn.last.blob); });
  root.addEventListener('loupe:report', () => {
    const L = mn.last; if (!L) return;
    logFeedback(L.a.id, 'wrong_id: ' + (L.a.name || ''));
    mnToast('Thanks, noted for next time');
  });
}

const mnNewPhoto = () => { mn.last = null; mnGoCamera(); };
const mnBarActs = {
  cancel: () => mnGoCamera(),
  new: mnNewPhoto,
  back: () => { mnPushRoute('tray'); mnShowGroup(); },
  stop: () => { const g = mn.group; g?.ctrl?.abort(); g?.jobs.forEach((c) => c.abort()); if (g) mnGroupDone(g); },
  rest: mnRunRest,
  async save(btn) {
    const L = mn.last;
    if (!L) return;
    btn.disabled = true;
    try {
      let th = L.a.thumb || null;
      if (!th && L.blob) { try { th = await thumb(L.blob, 160); } catch {} }
      const row = await mn.store.save({ ...L.a, deal: L.deal, notes: mn.notes || L.a.notes || null }, th);
      L.a.id = row.id; L.saved = true;
      if (mn.last === L) mnBar('result');
      mnToast('Saved to collection');
    } catch (err) {
      btn.disabled = false;
      mnToast("Couldn't save. " + (err?.message === 'Storage is full' ? 'Browser storage is full.' : 'Try again.'));
    }
  },
  async remove() {
    const L = mn.last; if (!L) return;
    const row = mn.store.list().find((r) => r.id === L.a.id);
    const paint = () => { if (mn.last === L && mn.route === 'result') mnBar('result'); };
    try {
      await mn.store.remove(L.a.id);
      L.saved = false; paint();
      mnToast('Removed.', { action: 'Undo', ms: 5000, onAction: async () => {
        if (row) { const { thumb: th, ...rest } = row; await mn.store.save(rest, th); L.saved = true; paint(); }
      } });
    } catch { mnToast("Couldn't remove it. Try again."); }
  },
  async share() {
    const L = mn.last; if (!L) return;
    const a = L.a, d = L.deal;
    const word = VERDICT_META[d?.verdict]?.word || 'No verdict yet';
    const text = `${titleParts(a).title}: ${word}.${d?.max_pay > 0 && a.ask != null ? ` Pay up to ${uiMoney(d.max_pay, a.currency)}.` : ''}${a.value_low != null ? ` Resale ≈ ${rangeText(a.value_low, a.value_high, a.currency).replace(/^≈ /, '')} (${priceSourceLabel(a)}).` : ''} Estimate, not an appraisal. (Loupe)`;
    try {
      if (navigator.share) { await navigator.share({ title: 'Loupe verdict', text }); return; }
      await navigator.clipboard.writeText(text);
      mnToast('Verdict copied');
    } catch (err) { if (err?.name !== 'AbortError') mnToast("Couldn't share. Try again."); }
  },
};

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
    if (mn.group) { mnPushRoute('tray'); mnShowGroup(); return; }
    if (mnIsDemo()) { mnDemoScan(); return; }
    location.replace('#camera');
    return;
  }
  if (r === 'tray') {
    if (mn.group) { mnShowGroup(); return; }
    if (mnIsDemo() && prev !== 'tray') { mnSampleScan('tray'); return; }
    location.replace('#camera');
    return;
  }
  mnGoCamera(false);
}

function mnOpenSaved(row) {
  mn.last = { a: { ...row }, deal: row.deal || computeDeal(row, mn.settings.deal), blob: null, item: null, saved: true };
  mnBadge(false);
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
    async scanAuto() { return { mode: 'single', items: [], more: 0 }; },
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
  mn.sheet = createSheet(mnEl('sheet'));
  mn.overlay = createOverlay(mnEl('frame'));
  mnWireSheet(mnEl('sheet'));
  mnEl('actbar').addEventListener('click', (e) => { const b = e.target.closest('[data-bar]'); if (b) mnBarActs[b.dataset.bar]?.(b); });
  mnEl('pill').addEventListener('click', () => { mnPushRoute('tray'); mnShowGroup(); });
  // the photo is framed again when the free space changes, not while the sheet is dragged over it
  let fitRaf = 0;
  const refit = () => { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(() => { mnFit(); if (mn.list && mn.group) mnPaintGroup(); }); };
  let lastTop = 0;
  mn.sheet.onSnap((x) => { if (x === 'peek' && mn.sheet.top !== lastTop) { lastTop = mn.sheet.top; refit(); } });
  addEventListener('resize', refit);
  // sample thumbnails live on the bench, in the dock and in the desktop panel
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sample]');
    if (b) { mnSampleScan(b.dataset.sample); return; }
    const o = e.target.closest('#sheet [data-open]');
    if (o) { const row = mn.store.list().find((r) => r.id === o.dataset.open); if (row) mnOpenSaved(row); }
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
  mnEl('shutter').addEventListener('click', () => mnShutter());
  for (const id of ['galIn', 'capIn']) {
    mnEl(id).addEventListener('click', () => mnStopCamera()); // the picker / system camera takes over
    mnEl(id).addEventListener('cancel', mnResumeCamera);
  }
  mnEl('closeIn').addEventListener('click', () => mnStopCamera());
  addEventListener('focus', mnResumeCamera); // picker dismissed without a photo
  fileFallback(mnEl('galIn'), (files) => mnAddFiles(files, false));
  fileFallback(mnEl('capIn'), (files) => mnAddFiles(files, true));
  fileFallback(mnEl('closeIn'), mnCloserPhoto);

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
