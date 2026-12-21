// ui/hud.js (Builder A). The glass HUD card that fills in stage by stage (DESIGN_SPEC §3.2, §4.2).
// Also exports the shared Lucide icon set and verdict metadata used by the other A screens.
import { esc, fmt } from '../lib/util.js';

/** Lucide paths (ISC licence), drawn with currentColor. */
export const UI_ICON_PATHS = {
  'circle-check': '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  'circle-x': '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  'circle-help': '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  handshake: '<path d="m11 17 2 2a1 1 0 1 0 3-3"/><path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4"/><path d="m21 3 1 11h-2"/><path d="M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3"/><path d="M3 4h8"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  'triangle-alert': '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  minus: '<path d="M5 12h14"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="m16 6-4-4-4 4"/><path d="M12 2v13"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  rotate: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3"/>',
  'wifi-off': '<path d="M12 20h.01"/><path d="M8.5 16.43a5 5 0 0 1 7 0"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"/><path d="M5 12.86a10 10 0 0 1 5.17-2.69"/><path d="m2 2 20 20"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  'camera-off': '<path d="M14.564 14.558a3 3 0 1 1-4.122-4.121"/><path d="m2 2 20 20"/><path d="M20 20H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 .819-.175"/><path d="M9.695 4.024A2 2 0 0 1 10.004 4h3.993a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v7.344"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
};

/** Money with the narrow symbol ($, €, £) and whole units; null -> '—'. */
export function uiMoney(n, cur) {
  if (n == null || n === '' || isNaN(n)) return '—';
  try {
    const small = Math.abs(+n) < 10 && !Number.isInteger(+n); // €0.20 must not round to €0
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur || 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: small ? 2 : 0, maximumFractionDigits: small ? 2 : 0 }).format(+n);
  } catch { return fmt(n, cur); }
}

/** Haptics only after a user gesture (browsers block it otherwise). */
export function uiVibrate(p) {
  try { if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(p); } catch {}
}

/** Inline SVG icon. cls adds classes (e.g. 'b' for the 2px stroke). */
export function uiIcon(name, cls = '') {
  return `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${UI_ICON_PATHS[name] || ''}</svg>`;
}

/** Verdict: always icon + word + colour (§2). */
export const VERDICT_META = {
  BUY: { word: 'BUY', icon: 'circle-check' },
  NEGOTIATE: { word: 'NEGOTIATE', icon: 'handshake' },
  PASS: { word: 'PASS', icon: 'circle-x' },
  CANT_TELL: { word: "CAN'T TELL", icon: 'circle-help' },
};
export const CHECK_META = {
  ok: { icon: 'check', word: 'Looks right' },
  warn: { icon: 'triangle-alert', word: 'Check this' },
  fail: { icon: 'x', word: 'Red flag' },
  unknown: { icon: 'minus', word: 'Not visible' },
};

/** The one-line reason under a verdict (§5). */
export function verdictLine(deal, a) {
  if (!deal) return '';
  const c = a?.currency;
  const max = uiMoney(deal.max_pay, c), open = uiMoney(deal.open_with, c);
  switch (deal.verdict) {
    case 'BUY': return `Pay up to ${max}`;
    case 'NEGOTIATE': return `Open at ${open}, walk away above ${max}`;
    case 'PASS': {
      const flag = (a?.checks || []).find((x) => x.status === 'fail');
      return flag ? `Originality red flag: ${flag.label}` : "Asking is above what it's worth to flip";
    }
    case 'CANT_TELL': return `Not sure enough to price. ${a?.photos_to_add?.[0] ? 'Add: ' + a.photos_to_add[0].replace(/^./, (m) => m.toLowerCase()) + '.' : 'Add a clearer photo.'}`;
    default: return 'Add the asking price for a verdict';
  }
}

/** Resale range as "$200–240" (one symbol, both ends) or ≈ mid. */
export function rangeText(lo, hi, cur) {
  if (lo == null && hi == null) return '—';
  if (lo == null || hi == null || lo === hi) return '≈ ' + uiMoney(lo ?? hi, cur);
  const a = uiMoney(lo, cur), b = uiMoney(hi, cur);
  const digits = b.replace(/[^\d.,\s]/g, '').trim();
  return `${a}–${digits || b}`;
}

/** Stamp markup (used by HUD and sheet). */
export function stampHtml(verdict, small = '') {
  const m = VERDICT_META[verdict];
  if (!m) return '';
  return `<div class="stamp ${verdict}" role="img" aria-label="Verdict: ${esc(m.word)}${small ? '. ' + esc(small) : ''}">${uiIcon(m.icon)}<span>${esc(m.word)}</span>${small ? `<small aria-hidden="true">${esc(small)}</small>` : ''}</div>`;
}

const HUD_ERR_TEXT = {
  rate_limited: (s) => `Free limit reached. Try again in ${s} s.`,
  network: () => "Couldn't reach the engine. Check your connection.",
  cors: () => "Couldn't reach the engine. Check your connection.",
  bad_output: () => 'The answer came back incomplete.',
  no_key: () => 'Add a key in Settings, or use the demo.',
  bad_key: () => 'Key rejected. Check it in Settings and test again.',
  no_credits: () => 'Live prices need credits. Showing a model estimate.',
  not_granted: () => 'Claude is not allowed on this page for you.',
};

/** createHud(rootEl) -> {reset(), stage(name, partial), verdict(deal, appraisal), error(err, onRetry)} */
export function createHud(rootEl) {
  let timer = null;
  let filled = {};
  rootEl.classList.add('hud', 'glass');
  rootEl.setAttribute('aria-label', 'Scan result');

  function shell() {
    rootEl.innerHTML = `
      <div class="hud-id"><h2 class="hud-name" data-f="name"><span class="shim w"></span></h2><p class="hud-origin" data-f="origin"></p></div>
      <dl class="hud-metrics">
        <div><dt>Asking</dt><dd data-f="ask"><span class="shim"></span></dd></div>
        <div><dt>Original</dt><dd data-f="orig"><span class="shim"></span></dd></div>
        <div><dt>Condition</dt><dd data-f="cond"><span class="shim"></span></dd></div>
        <div><dt>Resale</dt><dd data-f="resale"><span class="shim"></span></dd></div>
      </dl>
      <div class="hud-verdict" data-f="verdict"><div class="hud-wait">Verdict comes last</div></div>`;
  }
  const slot = (f) => rootEl.querySelector(`[data-f="${f}"]`);
  function put(f, html) {
    const el = slot(f);
    if (!el || filled[f] === html) return;
    filled[f] = html;
    el.innerHTML = html;
    el.classList.remove('fill');
    void el.offsetWidth; // restart the fill animation
    el.classList.add('fill');
  }
  function clearTimer() { if (timer) { clearInterval(timer); timer = null; } }

  function fillFrom(p) {
    const c = p.currency;
    if (p.name !== undefined) put('name', esc(p.name || 'Unidentified piece'));
    const origin = [p.origin || p.maker_or_issuer, p.year_or_period].filter(Boolean).join(' · ');
    if (origin) put('origin', esc(origin));
    if ('ask' in p) put('ask', p.ask == null ? '<span style="color:var(--on-glass-mute)" aria-label="Not set">—</span>' : esc(uiMoney(p.ask, c)));
    if ('original_pct' in p) put('orig', p.original_pct == null ? '—' : p.original_pct + '%');
    if ('condition_pct' in p) put('cond', p.condition_pct == null ? esc(p.condition_grade || '—') : p.condition_pct + '%');
    if ('value_mid' in p) put('resale', esc(rangeText(p.value_low, p.value_high, c)));
  }

  const api = {
    reset() {
      clearTimer();
      filled = {};
      shell();
      rootEl.hidden = false;
    },
    hide() { clearTimer(); rootEl.hidden = true; },
    stage(name, partial = {}) {
      if (!rootEl.firstElementChild) api.reset();
      fillFrom(partial);
    },
    verdict(deal, a) {
      clearTimer();
      if (!rootEl.firstElementChild) api.reset();
      fillFrom(a || {});
      // the scan is over: any cell still waiting has no answer, so stop the shimmer
      rootEl.querySelectorAll('.shim').forEach((sh) => sh.replaceWith(document.createTextNode('—')));
      const v = deal?.verdict;
      if (v) {
        const small = v === 'BUY' ? `Pay up to ${uiMoney(deal.max_pay, a.currency)}`
          : v === 'NEGOTIATE' ? `Open at ${uiMoney(deal.open_with, a.currency)}`
          : v === 'PASS' ? ((a.checks || []).some((x) => x.status === 'fail') ? 'Red flag' : 'Too high') : 'More photos';
        put('verdict', stampHtml(v, small));
        uiVibrate([8, 40, 8]);
      } else {
        put('verdict', `<button type="button" class="hud-ask btn" data-act="ask">${uiIcon('tag')}<span>Add the asking price for a verdict</span></button>`);
        slot('verdict').querySelector('[data-act=ask]').onclick = () => rootEl.dispatchEvent(new CustomEvent('loupe:needask', { bubbles: true }));
      }
    },
    error(err, onRetry) {
      clearTimer();
      if (!rootEl.firstElementChild) api.reset();
      rootEl.hidden = false;
      const code = err?.code || 'network';
      let secs = Math.max(1, Math.round(+err?.retryAfter || 40));
      const text = err?.uiText || (HUD_ERR_TEXT[code] || (() => err?.message || 'Something went wrong. Try again.'))(secs);
      const showDemo = code === 'network' || code === 'cors' || code === 'no_key' || code === 'not_granted';
      const canRetry = code !== 'no_key' && code !== 'not_granted' && code !== 'bad_key';
      filled.verdict = null;
      slot('verdict').innerHTML = `<div class="hud-msg err" role="alert">${uiIcon(code === 'rate_limited' ? 'clock' : code === 'network' || code === 'cors' ? 'wifi-off' : 'triangle-alert')}
        <p data-msg>${esc(text)}</p>
        ${canRetry ? `<button type="button" class="btn" data-act="retry"${code === 'rate_limited' ? ' disabled' : ''}>Retry</button>` : ''}
        ${showDemo ? '<button type="button" class="btn brass" data-act="demo">Use demo</button>' : ''}
        ${code === 'bad_key' || code === 'no_key' || err?.uiText ? '<button type="button" class="btn" data-act="settings">Settings</button>' : ''}</div>`;
      // partial rows stay; unfilled shimmer stops so nothing pretends to load
      rootEl.querySelectorAll('.shim').forEach((s) => s.replaceWith(document.createTextNode(s.closest('[data-f=name]') ? 'No answer yet' : '—')));
      const r = slot('verdict').querySelector('[data-act=retry]');
      if (r && onRetry) r.onclick = () => onRetry();
      const d = slot('verdict').querySelector('[data-act=demo]');
      if (d) d.onclick = () => rootEl.dispatchEvent(new CustomEvent('loupe:usedemo', { bubbles: true }));
      const s = slot('verdict').querySelector('[data-act=settings]');
      if (s) s.onclick = () => { location.hash = '#settings'; };
      if (code === 'rate_limited') {
        const msg = slot('verdict').querySelector('[data-msg]');
        timer = setInterval(() => {
          secs -= 1;
          if (secs <= 0) {
            clearTimer();
            msg.textContent = 'Ready. Try the scan again.';
            if (r) { r.disabled = false; r.classList.add('brass'); r.focus({ preventScroll: true }); }
          } else msg.textContent = HUD_ERR_TEXT.rate_limited(secs);
        }, 1000);
      }
    },
  };
  return api;
}
