// ui/overlay.js (Builder C). Brass reticle, pinned originality checks, price tag and tray tags over the stage. §8 signature:
//   createOverlay(stageEl) -> {reticle(state, box?), checks(list, onPick), priceTag(box, text), tray(tray, onPick), focusCheck(i), clear()}
// Boxes are box_2d [ymin,xmin,ymax,xmax] on a 0-1000 grid of the photo. The layer is fitted to the photo's
// rendered rect (object-fit maths on the still), so % positions inside it land on the photo at any size.
import { boxToPct, dedupeBoxes } from '../lib/schema.js';
import { esc } from '../lib/util.js';

const OV_ICON = {
  ok: '<path d="M20 6 9 17l-5-5"/>',
  warn: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  fail: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  unknown: '<path d="M5 12h14"/>',
};
const OV_WORD = { ok: 'looks right', warn: 'check this', fail: 'red flag', unknown: 'not sure' };
const OV_FLAG_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/></svg>';
const OV_REDUCED = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

function ovSvg(status) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${OV_ICON[status] || OV_ICON.unknown}</svg>`;
}

function ovPlace(el, box) {
  const p = boxToPct(box);
  if (!p) return false;
  el.style.left = p.left + '%';
  el.style.top = p.top + '%';
  el.style.width = p.width + '%';
  el.style.height = p.height + '%';
  return true;
}

/** Rendered content rect of an <img> inside its own box, honouring object-fit (cover/contain/fill/none/scale-down). */
function ovContentRect(img) {
  const w = img.clientWidth, h = img.clientHeight;
  const nw = img.naturalWidth, nh = img.naturalHeight;
  if (!w || !h || !nw || !nh) return null;
  const fit = getComputedStyle(img).objectFit || 'fill';
  let cw = w, ch = h;
  if (fit === 'cover' || fit === 'contain' || fit === 'scale-down' || fit === 'none') {
    let s = 1;
    if (fit === 'cover') s = Math.max(w / nw, h / nh);
    else if (fit === 'contain') s = Math.min(w / nw, h / nh);
    else if (fit === 'scale-down') s = Math.min(1, w / nw, h / nh);
    cw = nw * s; ch = nh * s;
  }
  return { left: img.offsetLeft + (w - cw) / 2, top: img.offsetTop + (h - ch) / 2, width: cw, height: ch };
}

export function createOverlay(stageEl) {
  const layer = document.createElement('div');
  layer.className = 'ov';
  stageEl.appendChild(layer);

  // reticle: four brass corner brackets + a scan line
  const ret = document.createElement('div');
  ret.className = 'ov-ret idle';
  ret.setAttribute('aria-hidden', 'true');
  ret.innerHTML = '<i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i><i class="scan"></i>';
  layer.appendChild(ret);

  const boxes = document.createElement('div'); // regions + pins + tray tags
  boxes.className = 'ov-items';
  layer.appendChild(boxes);

  const img = stageEl.querySelector('img');
  const st = { state: 'idle', box: null, scanning: false, pins: [], regions: [], price: null, priceBox: null, trayOn: false, focus: -1, timers: [] };
  let scanTimer = 0;

  const stillOn = () => img && !img.hidden && img.getAttribute('src') && img.naturalWidth > 0;

  // ---- layout ---------------------------------------------------------------
  function fitLayer() {
    const r = stillOn() ? ovContentRect(img) : null;
    if (r) {
      layer.classList.add('on-still');
      layer.style.left = r.left + 'px';
      layer.style.top = r.top + 'px';
      layer.style.width = r.width + 'px';
      layer.style.height = r.height + 'px';
    } else {
      layer.classList.remove('on-still');
      layer.style.left = layer.style.top = '0px';
      layer.style.width = layer.style.height = '100%';
    }
    return r;
  }

  function placeReticle() {
    if (st.box && st.state === 'locked' && stillOn()) {
      if (ovPlace(ret, st.box)) return;
    }
    const W = layer.clientWidth, H = layer.clientHeight;
    if (!W || !H) return;
    if (stillOn()) { // 12 % inset of the photo
      ret.style.left = '12%'; ret.style.top = '12%'; ret.style.width = '76%'; ret.style.height = '76%';
      return;
    }
    // live: 12 % side inset, centred in the visible band between the top bar and the dock
    const cs = getComputedStyle(document.documentElement);
    const dock = parseFloat(cs.getPropertyValue('--dock-h')) || 180;
    const top = 76, bottom = Math.min(H * 0.45, dock + 64);
    const band = Math.max(120, H - top - bottom);
    const w = W * 0.76;
    const h = Math.min(band, w * 1.2);
    ret.style.left = (W * 0.12) + 'px';
    ret.style.width = w + 'px';
    ret.style.top = (top + (band - h) / 2) + 'px';
    ret.style.height = h + 'px';
  }

  function nudgePins() { // keep 24px pins from sitting on top of each other
    const W = layer.clientWidth, H = layer.clientHeight;
    if (!W || !H) return;
    const placed = [];
    [...new Set(st.pins)].forEach((pin) => {
      if (!pin) return;
      const b = pin._box;
      let x = (b[1] / 1000) * W, y = (b[0] / 1000) * H;
      let dx = 0;
      for (let k = 0; k < 6 && placed.some((p) => Math.abs(p.x - (x + dx)) < 26 && Math.abs(p.y - y) < 26); k++) dx += 26;
      placed.push({ x: x + dx, y });
      pin.style.setProperty('--nx', dx + 'px');
    });
  }

  function placePrice() {
    const el = st.price;
    if (!el) return;
    const p = boxToPct(st.priceBox);
    if (!p) { el.hidden = true; return; }
    el.hidden = false;
    const W = layer.clientWidth, H = layer.clientHeight;
    const right = ((p.left + p.width) / 100) * W;
    const cy = ((p.top + p.height / 2) / 100) * H;
    const tw = el.offsetWidth || 84;
    // keep the tag on the photo: right of the box, else left of it (mirrored), else tucked inside the box's right edge
    const left = (p.left / 100) * W;
    let mode = 'right', x = right + 8;
    if (right + 8 + tw > W) {
      if (left - 8 - tw >= 0) { mode = 'left'; x = left - 8 - tw; }
      else { mode = 'inside'; x = Math.min(Math.max(4, right - tw - 8), W - tw - 4); }
    }
    el.classList.toggle('flip', mode === 'left');
    el.classList.toggle('inside', mode === 'inside');
    el.style.left = Math.max(0, x) + 'px';
    el.style.top = Math.min(Math.max(cy, 18), H - 18) + 'px';
  }

  function layout() {
    fitLayer();
    placeReticle();
    nudgePins();
    placePrice();
  }

  let raf = 0;
  const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(layout); };
  const ro = new ResizeObserver(schedule);
  ro.observe(stageEl);
  if (img) {
    ro.observe(img);
    img.addEventListener('load', schedule);
    new MutationObserver(schedule).observe(img, { attributes: true, attributeFilter: ['hidden', 'src'] });
  }
  addEventListener('resize', schedule);
  addEventListener('orientationchange', schedule);

  // ---- helpers ----------------------------------------------------------------
  const later = (fn, ms) => { const t = setTimeout(fn, ms); st.timers.push(t); };
  const clearTimers = () => { st.timers.forEach(clearTimeout); st.timers = []; };
  const setScanning = (on) => {
    st.scanning = on;
    ret.classList.toggle('scanning', on);
    clearTimeout(scanTimer);
    if (on) scanTimer = setTimeout(() => setScanning(false), 12000); // safety: never sweep forever
  };
  const clearSel = (sel) => boxes.querySelectorAll(sel).forEach((n) => n.remove());

  function drawChecks(list, onPick) {
    clearSel('.ov-chk');
    st.pins = [];
    st.regions = [];
    st.focus = -1;
    let n = 0;
    // v2.5: checks whose boxes mark the same region (IoU > 0.5) share ONE pin, so a single coin never shows "1" and "2"
    // stacked on top of each other. The pin keeps the first check's number; the sheet still lists every check.
    const onStage = (list || []).map((c) => (c && c.box_2d && (c.photo == null || c.photo === 0) ? c : null));
    dedupeBoxes(onStage).forEach((grp) => {
      const i = grp.index, c = list[i];
      const p = boxToPct(c.box_2d);
      if (!p) return;
      const group = grp.merged.map((k) => list[k]);
      const rank = { fail: 3, warn: 2, unknown: 1, ok: 0 };
      const worst = group.reduce((w, x) => ((rank[x.status] ?? 1) > (rank[w] ?? 1) ? x.status : w), c.status);
      const status = OV_ICON[worst] ? worst : 'unknown';
      const reg = document.createElement('div');
      reg.className = `ov-chk ov-reg s-${status}`;
      ovPlace(reg, c.box_2d);
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = `ov-chk ov-pin s-${status}`;
      pin.style.left = p.left + '%';
      pin.style.top = p.top + '%';
      pin.innerHTML = `<span class="n">${i + 1}</span><span class="b">${ovSvg(status)}</span>`;
      pin.setAttribute('aria-label', group.length > 1
        ? `Checks ${grp.merged.map((k) => k + 1).join(', ')}: ${group.map((x) => x.label || 'check').join(', ')}, ${OV_WORD[status]}`
        : `Check ${i + 1}: ${c.label || 'check'}, ${OV_WORD[status]}`);
      pin._box = [p.top * 10, p.left * 10];
      pin.addEventListener('click', (e) => { e.stopPropagation(); onPick?.(i); });
      const delay = OV_REDUCED.matches ? 0 : n * 150;
      pin.style.animationDelay = delay + 'ms';
      reg.style.animationDelay = delay + 'ms';
      boxes.appendChild(reg);
      boxes.appendChild(pin);
      for (const k of grp.merged) { st.pins[k] = pin; st.regions[k] = reg; }
      n++;
    });
    layer.classList.toggle('has-pins', n > 0);
    nudgePins();
  }

  // ---- API ------------------------------------------------------------------
  return {
    /** idle: breathing brackets. scanning: sweep line. locked: snap to box (220 ms) and stay as the frame for the pins. */
    reticle(state, box) {
      fitLayer();
      st.trayOn = false;
      ret.hidden = false;
      layer.classList.remove('tray-on');
      if (state === 'scanning') {
        st.state = 'scanning'; st.box = null;
        setScanning(true);
      } else if (state === 'locked' && box && boxToPct(box)) {
        st.state = 'locked'; st.box = box;
        // keep sweeping if we were scanning: the item is locked but the answer is still coming
      } else {
        st.state = 'idle'; st.box = null;
        setScanning(false);
      }
      ret.classList.toggle('idle', st.state === 'idle');
      ret.classList.toggle('locked', st.state === 'locked');
      placeReticle();
    },

    /** Numbered pins at the top-left of each check's box_2d. Checks without a box stay list-only in the sheet. */
    checks(list, onPick) {
      fitLayer();
      drawChecks(list, onPick);
    },

    /** Brass tag "≈ $220" hung on the right edge of item_box. Falsy text or box hides it. */
    priceTag(box, text) {
      st.price?.remove();
      st.price = null;
      st.priceBox = null;
      setScanning(false); // resale is the last staged step
      if (!text || !boxToPct(box)) return;
      const el = document.createElement('div');
      el.className = 'ov-price';
      el.innerHTML = `<span>${esc(text)}</span>`;
      el.setAttribute('role', 'note');
      el.setAttribute('aria-label', `Resale about ${String(text).replace(/^≈\s*/, '')}`);
      layer.appendChild(el);
      st.price = el;
      st.priceBox = box;
      fitLayer();
      placePrice();
    },

    /** Numbered tray chips; best item gets the brass chip, box and the "Check this one" flag. onPick(item). */
    tray(tray, onPick) {
      fitLayer();
      clearSel('.ov-t');
      setScanning(false);
      const items = (tray && tray.items) || [];
      st.trayOn = items.length > 0;
      ret.hidden = st.trayOn; // tags replace the reticle on a tray
      layer.classList.toggle('tray-on', st.trayOn);
      let n = 0;
      const order = [...items].sort((a, b) => (a.best ? 1 : 0) - (b.best ? 1 : 0)); // best drawn last, on top
      order.forEach((it) => {
        if (!boxToPct(it.box_2d)) return;
        const low = it.score != null && it.score < 0.25;
        const el = document.createElement('div');
        el.className = 'ov-t' + (it.best ? ' best' : '') + (low ? ' low' : '');
        ovPlace(el, it.box_2d);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ov-tag';
        b.textContent = it.label;
        const est = it.est_low != null && it.est_high != null ? `, about ${it.est_low} to ${it.est_high}` : '';
        b.setAttribute('aria-label', `Piece ${it.label}: ${it.guess || 'unknown'}${est}${it.best ? '. Check this one' : ''}`);
        b.addEventListener('click', (e) => { e.stopPropagation(); onPick?.(it); });
        el.appendChild(b);
        if (it.best) {
          const f = document.createElement('button');
          f.type = 'button';
          f.className = 'ov-flag';
          f.innerHTML = `${OV_FLAG_SVG}<span>Check this one</span>`;
          f.tabIndex = -1; // the numbered tag is the keyboard target
          f.setAttribute('aria-hidden', 'true');
          f.addEventListener('click', (e) => { e.stopPropagation(); onPick?.(it); });
          el.appendChild(f);
          // flag above the box unless it would leave the photo, then below
          if (boxToPct(it.box_2d).top < 9) el.classList.add('flag-below');
        }
        el.style.animationDelay = (OV_REDUCED.matches ? 0 : n * 60) + 'ms';
        boxes.appendChild(el);
        n++;
      });
      // the "Check this one" flag must never cover another piece's number tag (audit P1-6)
      requestAnimationFrame(() => {
        const best = boxes.querySelector('.ov-t.best');
        const flag = best?.querySelector('.ov-flag');
        if (!flag) return;
        const hit = (r, s) => r.left < s.right && r.right > s.left && r.top < s.bottom && r.bottom > s.top;
        const others = [...boxes.querySelectorAll('.ov-t:not(.best) .ov-tag')].map((t) => t.getBoundingClientRect());
        if (others.some((o) => hit(flag.getBoundingClientRect(), o))) {
          best.classList.toggle('flag-below');
          if (others.some((o) => hit(flag.getBoundingClientRect(), o))) best.classList.add('flag-inside');
        }
      });
    },

    /** Highlights pin i (from a sheet row tap) and dims the others. */
    focusCheck(i) {
      st.focus = i;
      layer.classList.toggle('focusing', i != null && i >= 0 && !!st.pins[i]);
      const on = st.pins[i];
      st.pins.forEach((p, k) => {
        if (!p) return;
        p.classList.toggle('on', p === on); // merged checks share one pin
        st.regions[k]?.classList.toggle('on', p === on);
      });
      const p = st.pins[i];
      if (p) { p.classList.remove('ping'); void p.offsetWidth; p.classList.add('ping'); }
    },

    /** Removes pins, tags and the price tag; the reticle goes back to idle (breathing on the live camera). */
    clear() {
      clearTimers();
      clearSel('.ov-chk,.ov-t');
      st.pins = []; st.regions = []; st.focus = -1; st.trayOn = false;
      st.price?.remove(); st.price = null; st.priceBox = null;
      layer.classList.remove('has-pins', 'focusing', 'tray-on');
      ret.hidden = false;
      st.state = 'idle'; st.box = null;
      setScanning(false);
      ret.classList.add('idle');
      ret.classList.remove('locked');
      schedule();
    },
  };
}
