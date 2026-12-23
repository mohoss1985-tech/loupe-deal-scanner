// ui/overlay.js (Builder C, v2.7 group tags). Brass reticle, pinned originality checks and the numbered pieces of a group:
//   createOverlay(stageEl) -> {reticle(state, box?), checks(list, onPick), items(list, {sel, view, onPick}), select(id), focusCheck(i), clear()}
// Boxes are box_2d [ymin,xmin,ymax,xmax] on a 0-1000 grid of the photo. The layer is fitted to the photo's
// rendered rect (object-fit maths on the still), so % positions inside it land on the photo at any size.
import { boxToPct, dedupeBoxes } from '../lib/schema.js';

const OV_ICON = {
  ok: '<path d="M20 6 9 17l-5-5"/>',
  warn: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  fail: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  unknown: '<path d="M5 12h14"/>',
};
const OV_WORD = { ok: 'looks right', warn: 'check this', fail: 'red flag', unknown: 'not sure' };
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

  const boxes = document.createElement('div'); // regions, pins, group boxes and tags
  boxes.className = 'ov-items';
  layer.appendChild(boxes);

  const img = stageEl.querySelector('img');
  const st = { state: 'idle', box: null, scanning: false, pins: [], regions: [], group: new Map(), sel: null, view: null, focus: -1, timers: [] };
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

  /** Tags of a group. Each piece keeps its number; the price joins it when there is room. Highest value is placed first.
   *  A tag tries its box's corners, then the edges, and takes the first spot that is clear of the other tags. */
  function placeTags() {
    if (!st.group.size) return;
    const W = layer.clientWidth, H = layer.clientHeight;
    if (!W || !H) return;
    const lr = layer.getBoundingClientRect(), v = st.view || { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const vis = { l: Math.max(2, v.left - lr.left + 4), t: Math.max(2, v.top - lr.top + 4), r: Math.min(W - 2, v.right - lr.left - 4), b: Math.min(H - 2, v.bottom - lr.top - 4) };
    const all = [...st.group.values()];
    all.forEach((g) => {
      const [y0, x0, y1, x1] = g.box;
      g.r = { l: x0 / 1000 * W, t: y0 / 1000 * H, r: x1 / 1000 * W, b: y1 / 1000 * H };
      const w = g.r.r - g.r.l, h = g.r.b - g.r.t;
      g.el.style.setProperty('--hx', Math.min(0, (w - 44) / 2) + 'px'); // 44 px touch area on small pieces
      g.el.style.setProperty('--hy', Math.min(0, (h - 44) / 2) + 'px');
    });
    const over = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
    const placed = [];
    const best = (g, w, h) => {
      const { l, t, r, b } = g.r, cx = (l + r) / 2;
      const spots = [[l - 4, t - h / 2], [r - w + 4, t - h / 2], [l - 4, b - h / 2], [r - w + 4, b - h / 2], [cx - w / 2, t - h - 2], [cx - w / 2, b + 2], [cx - w / 2, (t + b) / 2 - h / 2]];
      let win = null;
      spots.forEach(([x, y], k) => {
        x = Math.min(Math.max(x, vis.l), vis.r - w); y = Math.min(Math.max(y, vis.t), vis.b - h);
        const q = { l: x, t: y, r: x + w, b: y + h };
        const tags = placed.reduce((s2, o) => s2 + over(q, { l: o.l - 2, t: o.t - 2, r: o.r + 2, b: o.b + 2 }), 0);
        const boxesHit = all.reduce((s2, o) => s2 + (o === g ? 0 : over(q, o.r)), 0);
        const cost = tags * 20 + boxesHit + k * 3;
        if (!win || cost < win.cost) win = { q, cost, tags, away: boxesHit / (w * h) };
      });
      return win;
    };
    const rank = (g) => (g.id === st.sel ? 1e12 : 0) + (g.mid ?? -1);
    // Passes: when a number finds no free spot, the price it runs into is folded to its number, and all are placed again.
    const order = all.slice().sort((a, b) => rank(b) - rank(a)), folded = new Set(), H26 = 26;
    for (let pass = 0; pass < 8; pass++) {
      placed.length = 0;
      let clash = false;
      for (const g of order) {
        let s2 = g.text && !folded.has(g) ? best(g, g.wP, H26) : null;
        const full = !!s2 && s2.tags === 0 && (s2.away < 0.45 || g.id === st.sel);
        if (!full) s2 = best(g, g.wN, H26);
        g.full = full; g.at = s2.q; s2.q.g = g;
        if (s2.tags > 0) for (const o of placed) if (o.g.full && over(s2.q, o) > 0) { folded.add(o.g); clash = true; }
        placed.push(s2.q);
      }
      if (!clash) break;
    }
    for (const g of all) {
      g.tag.classList.toggle('short', !g.full);
      g.tag.style.transform = `translate(${Math.round(g.at.l)}px,${Math.round(g.at.t)}px)`;
    }
  }

  function layout() {
    fitLayer();
    placeReticle();
    nudgePins();
    placeTags();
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
      ret.hidden = false;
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

    /** Stops the sweep line (the answer is in, or the engine skipped a stage). */
    settle() { setScanning(false); },

    /** Numbered pieces, updated in place by id. list = [{id, label, box_2d, status, text, tone, mid, aria}]. onPick(id). */
    items(list, { sel = null, view = null, onPick } = {}) {
      fitLayer();
      st.view = view;
      ret.hidden = list.length > 0;
      layer.classList.toggle('group-on', list.length > 0);
      if (list.length) setScanning(false);
      const ids = new Set(list.map((x) => x.id));
      for (const [id, g] of st.group) if (!ids.has(id)) { g.el.remove(); g.tag.remove(); st.group.delete(id); }
      list.forEach((it, i) => {
        let g = st.group.get(it.id);
        if (!g) {
          const el = document.createElement('button');
          el.type = 'button';
          const tag = document.createElement('span');
          tag.setAttribute('aria-hidden', 'true');
          tag.innerHTML = '<b></b><span></span>';
          for (const x of [el, tag]) x.addEventListener('click', (e) => { e.stopPropagation(); onPick?.(it.id); });
          el.style.animationDelay = tag.style.animationDelay = (OV_REDUCED.matches ? 0 : i * 35) + 'ms';
          boxes.append(el, tag);
          st.group.set(it.id, g = { id: it.id, el, tag });
        }
        const [y0, x0, y1, x1] = it.box_2d;
        g.box = it.box_2d; g.mid = it.mid; g.text = it.text || '';
        g.el.className = `ov-g st-${it.status}${it.tone ? ' ' + it.tone : ''}`;
        g.el.style.cssText += `;left:${x0 / 10}%;top:${y0 / 10}%;width:${(x1 - x0) / 10}%;height:${(y1 - y0) / 10}%;z-index:${1000 - Math.round((y1 - y0) * (x1 - x0) / 1000)}`;
        g.el.setAttribute('aria-label', it.aria);
        g.tag.className = `ov-gt num st-${it.status}${it.tone ? ' ' + it.tone : ''}`;
        const [n, p] = g.tag.children;
        n.textContent = it.label;
        if (p.textContent !== g.text) p.textContent = g.text;
        g.wP = g.tag.offsetWidth; // full width with the price
        g.wN = Math.max(26, n.offsetWidth + 14);
      });
      this.select(sel);
    },

    /** Rings one piece and steps the others back. */
    select(id) {
      st.sel = st.group.has(id) ? id : null;
      layer.classList.toggle('has-sel', st.sel != null);
      for (const [k, g] of st.group) {
        g.el.classList.toggle('sel', k === st.sel); g.tag.classList.toggle('sel', k === st.sel);
        g.el.setAttribute('aria-pressed', String(k === st.sel));
      }
      placeTags();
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

    /** Removes pins, boxes and tags; the reticle goes back to idle (breathing on the live camera). */
    clear() {
      clearTimers();
      clearSel('.ov-chk,.ov-g,.ov-gt');
      st.pins = []; st.regions = []; st.focus = -1; st.group.clear(); st.sel = null;
      layer.classList.remove('has-pins', 'focusing', 'group-on', 'has-sel');
      ret.hidden = false;
      st.state = 'idle'; st.box = null;
      setScanning(false);
      ret.classList.add('idle');
      ret.classList.remove('locked');
      schedule();
    },
  };
}
