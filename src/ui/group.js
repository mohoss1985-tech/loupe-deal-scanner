// ui/group.js (v2.7). Several pieces in one photo: the list under the photo. Item and scanAuto: DESIGN_SPEC §8 v2.7.
// Pure helpers first (tested without a DOM), then createGroupList(), which keeps one row per item id and updates rows
// in place, so results can fill in while the user types a price or scrolls.
import { esc } from '../lib/util.js';
import { uiIcon, uiMoney, rangeText, VERDICT_META, titleParts } from './hud.js';

const GR_BUSY = ['found', 'reading', 'pricing'];
const GR_KIND = { watch: 'Watch', coin: 'Coin', banknote: 'Banknote' };
export const groupBusy = (it) => GR_BUSY.includes(it.status);
export const groupMid = (it) => (it.value ? it.value.mid ?? (it.value.low + it.value.high) / 2 : null);

/** What the row says about where the figure comes from. Asking and sold are never mixed up. */
export function groupBasis(v) {
  if (!v) return '';
  if (v.sample || v.basis === 'sample') return 'Sample, not real';
  return { market_sold: 'Sold prices', market_asking: 'Asking prices', asking_listings: 'Asking prices', catalogue: 'Price guide', face_value: 'Face value' }[v.basis] || 'Source';
}

/** "€533–810". One exact figure (a face value) carries no "about" sign. */
export function groupRange(v) {
  if (!v) return '';
  const t = rangeText(v.low, v.high, v.currency);
  return v.basis === 'face_value' ? t.replace(/^≈ /, '') : t;
}

/** 'photo' = number order. 'value' = highest first, one currency at a time; pieces with no price come last, never hidden. */
export function groupSort(items, by) {
  const l = items.slice();
  if (by !== 'value') return l.sort((a, b) => a.label - b.label);
  const count = {};
  l.forEach((x) => { if (x.value) count[x.value.currency] = (count[x.value.currency] || 0) + 1; });
  const curs = Object.keys(count).sort((a, b) => count[b] - count[a]);
  const rank = { done: 0, unsure: 1, waiting: 2, error: 3 };
  return l.sort((a, b) => {
    if (!a.value !== !b.value) return a.value ? -1 : 1;
    if (a.value) return curs.indexOf(a.value.currency) - curs.indexOf(b.value.currency) || groupMid(b) - groupMid(a) || a.label - b.label;
    return (rank[a.status] ?? 4) - (rank[b.status] ?? 4) || a.label - b.label;
  });
}

/** "3 priced, 1 without a price, 2 to check": every piece is counted, so an unpriced one never disappears. */
export function groupSummary(items) {
  const n = (f) => items.filter(f).length;
  const priced = n((x) => x.value), busy = n(groupBusy);
  const bare = n((x) => x.status === 'done' && !x.value), todo = n((x) => ['unsure', 'waiting', 'error'].includes(x.status) && !x.value);
  if (busy && !priced && !bare && !todo) return 'Reading them one by one';
  return [`${priced} priced`, busy ? `${busy} in progress` : '', bare ? `${bare} without a price` : '', todo ? `${todo} to check` : ''].filter(Boolean).join(', ');
}

/** Row title for every state. */
export function groupTitle(it) {
  if (it.analysis?.name || it.name) return titleParts(it.analysis?.name ? it.analysis : { name: it.name, category: it.kind }).title;
  if (it.status === 'unsure') return 'Not sure what this is';
  if (it.status === 'error') return 'Could not read this one';
  return GR_KIND[it.kind] || 'Piece';
}

/** One button per state that needs the user. */
export function groupActions(it) {
  if (it.status === 'unsure') return [...(it.analysis || it.name ? [['settle', 'Choose', '']] : []), ['closer', it.analysis || it.name ? 'Closer photo' : 'Take a closer photo', 'camera']];
  if (it.status === 'waiting') return [['run', it.wait === 'price' || it.analysis ? 'Look up price' : 'Read this one', 'search']];
  if (it.status === 'error') return [['run', 'Try again', 'rotate'], ['closer', 'Closer photo', 'camera']];
  return [];
}

const GR_STATE = { found: 'In line', reading: 'Reading…', pricing: 'Looking for a price…' };

function grSource(v) {
  const label = groupBasis(v);
  if (!v.source?.url) return `<span class="gi-src">${esc(label)}</span>`;
  return `<a class="gi-src" href="${esc(v.source.url)}" target="_blank" rel="noopener" aria-label="${esc(`${label}, source ${v.source.name}, opens a new tab`)}"><span>${esc(label)}, ${esc(v.source.name)}</span></a>`;
}

/** Everything in a row except the price field, which is kept alive while the user types. */
export function groupRowHtml(it, { url = '', deal = null, same = 0 } = {}) {
  const t = groupTitle(it), v = it.value, busy = groupBusy(it);
  const range = groupRange(v);
  const sub = busy ? GR_STATE[it.status] : v ? '' : it.message || (it.status === 'done' ? 'No sourced price found.' : '');
  const acts = groupActions(it);
  const m = deal?.verdict && VERDICT_META[deal.verdict];
  const line = !m ? '' : deal.verdict === 'BUY' || deal.verdict === 'NEGOTIATE' ? (deal.max_pay > 0 ? `Pay up to ${uiMoney(deal.max_pay, v?.currency)}` : '') : deal.verdict === 'PASS' ? (deal.max_pay > 0 ? `Above ${uiMoney(deal.max_pay, v?.currency)}, your limit` : 'Fees eat the resale') : '';
  const open = it.status === 'done' || it.analysis;
  const inner = `<span class="gi-img">${url ? `<img src="${esc(url)}" alt="">` : ''}<span class="gi-n">${esc(it.label)}</span></span>
    <span class="gi-t"><b>${esc(t)}</b>${sub ? `<small>${busy ? '<i class="pulse" aria-hidden="true"></i>' : ''}${esc(sub)}</small>` : ''}${same > 1 ? `<small>${same} of these in the photo</small>` : ''}</span>
    ${v ? `<span class="gi-v num">${esc(range)}</span>` : open ? uiIcon('chevron-right') : ''}`;
  return `${open ? `<button type="button" class="gi-main" data-gi="open" aria-label="${esc(`Piece ${it.label}: ${t}${range ? `, ${range}` : ''}${sub ? `. ${sub}` : ''}. Open details`)}">${inner}</button>` : `<div class="gi-main">${inner}</div>`}
    ${v ? `<div class="gi-foot">${grSource(v)}<span data-ask-slot></span></div>` : ''}
    ${m ? `<p class="gi-deal ${deal.verdict}">${uiIcon(m.icon, 'b')}<b>${esc(m.word)}</b>${line ? `<span>${esc(line)}</span>` : ''}</p>` : ''}
    ${acts.length ? `<div class="gi-acts">${acts.map(([k, l, ic]) => `<button type="button" class="btn sm" data-gi="${k}">${ic ? uiIcon(ic, 'b') : ''}${esc(l)}<span class="vh">, piece ${esc(it.label)}</span></button>`).join('')}</div>` : ''}`;
}

/**
 * createGroupList(root, {onAct(kind, id), onAsk(id, number|null), onSelect(id), onSort(by), symbol(cur)}) ->
 *   {update(state), select(id, scroll), focusRow(id), destroy()}
 * state = {items, more, sort, running, sel, urls: Map id->url, deals: {id: deal}, asks: {id: number}, each: {text}|null}
 */
export function createGroupList(root, h) {
  root.innerHTML = `<header class="gr-head"><h2 class="gr-title" tabindex="-1"></h2>
      <div class="segl gr-sort" role="group" aria-label="Sort the list"><button type="button" data-sort="value">Value</button><button type="button" data-sort="photo">Number</button></div><p class="gr-sum" role="status"></p></header>
    <div class="gr-each" hidden></div>
    <ol class="gr-list" aria-label="Pieces in the photo"></ol>
    <div class="gr-end"></div>`;
  const $ = (s) => root.querySelector(s);
  const list = $('.gr-list');
  const rows = new Map(); // id -> {li, html, input}
  let st = null, order = '', eachHtml = '', endHtml = '';

  root.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => h.onSort(b.dataset.sort)));
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-gi]');
    if (!b) return;
    const id = b.closest('.gi')?.dataset.id;
    h.onAct(b.dataset.gi, id);
  });

  function parse(v) { const n = parseFloat(String(v).replace(/[^\d.,]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; }

  function makeInput(it) {
    const lab = document.createElement('label');
    lab.className = 'gi-ask';
    lab.innerHTML = `<span class="vh">Asking price of piece ${esc(it.label)}</span><span class="cur" aria-hidden="true"></span><input inputmode="decimal" autocomplete="off" enterkeyhint="next" placeholder="Asking">`;
    const inp = lab.querySelector('input');
    const id = it.id;
    inp.addEventListener('focus', () => h.onSelect(id));
    inp.addEventListener('input', () => h.onAsk(id, parse(inp.value)));
    inp.addEventListener('keydown', (e) => { // Enter / "next" on the keyboard walks down the priced rows
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const all = [...list.querySelectorAll('.gi-ask input')], nx = all[all.indexOf(inp) + 1];
      if (nx) nx.focus(); else inp.blur();
    });
    return lab;
  }

  function paintRow(it) {
    let r = rows.get(it.id);
    if (!r) {
      const li = document.createElement('li');
      li.className = 'gi';
      li.dataset.id = it.id;
      r = { li, html: '', input: null };
      rows.set(it.id, r);
      list.appendChild(li);
    }
    const same = it.group ? st.items.filter((x) => x.group === it.group).length : 0;
    const html = groupRowHtml(it, { url: st.urls.get(it.id), deal: st.deals[it.id], same });
    r.li.dataset.status = it.status;
    r.li.classList.toggle('priced', !!it.value);
    if (html !== r.html) {
      const typing = r.input && r.input.contains(document.activeElement);
      const sel = typing ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
      const act = !typing && r.li.contains(document.activeElement) ? document.activeElement.dataset.gi : null;
      const had = r.html;
      r.html = html;
      r.li.innerHTML = html;
      if (it.value) {
        r.input ??= makeInput(it);
        r.input.querySelector('.cur').textContent = h.symbol(it.value.currency);
        r.li.querySelector('[data-ask-slot]').replaceWith(r.input);
        const i = r.input.querySelector('input');
        if (typing) { i.focus({ preventScroll: true }); try { i.setSelectionRange(...sel); } catch {} }
        else i.value = st.asks[it.id] ?? '';
        if (had && !/gi-v/.test(had)) r.li.querySelector('.gi-v')?.classList.add('fill');
      }
      if (act) (r.li.querySelector(`[data-gi="${act}"]`) || r.li.querySelector('[data-gi]'))?.focus({ preventScroll: true });
    }
  }

  function reorder(sorted, animate) {
    const key = sorted.map((x) => x.id).join();
    if (key === order) return;
    const first = order === '';
    order = key;
    const typing = list.contains(document.activeElement) ? document.activeElement : null;
    const from = animate && !first ? new Map([...rows].map(([id, r]) => [id, r.li.getBoundingClientRect().top])) : null;
    sorted.forEach((x) => list.appendChild(rows.get(x.id).li));
    if (typing && document.activeElement !== typing) typing.focus({ preventScroll: true });
    if (from) for (const [id, r] of rows) {
      const dy = from.get(id) - r.li.getBoundingClientRect().top;
      if (dy) r.li.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.32,.72,0,1)' });
    }
  }

  const api = {
    update(state) {
      st = state;
      const n = st.items.length;
      $('.gr-title').textContent = `${n} ${n === 1 ? 'piece' : 'pieces'}`;
      const sum = groupSummary(st.items);
      if ($('.gr-sum').textContent !== sum) $('.gr-sum').textContent = sum;
      root.querySelectorAll('[data-sort]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sort === st.sort)));
      const ids = new Set(st.items.map((x) => x.id));
      for (const [id, r] of rows) if (!ids.has(id)) { r.li.remove(); rows.delete(id); }
      st.items.forEach(paintRow);
      reorder(groupSort(st.items, st.sort), !matchMedia('(prefers-reduced-motion: reduce)').matches);
      const each = $('.gr-each');
      each.hidden = !st.each;
      const eh = st.each ? `<p>${esc(st.each.text)}</p>${st.each.can ? '<button type="button" class="btn sm" data-gi="each">Yes, each</button><button type="button" class="btn sm ghost" data-gi="noeach">No</button>' : '<button type="button" class="btn sm" data-gi="noeach">Got it</button>'}` : '';
      if (eachHtml !== eh) each.innerHTML = eachHtml = eh;
      const end = `${st.more ? `<p class="gr-more">${uiIcon('layers', 'b')}<span><b>${st.more} more ${st.more === 1 ? 'piece is' : 'pieces are'} in the photo.</b> Loupe reads 20 at a time. Take a second photo of the rest.</span></p>` : ''}
        <p class="disc">Estimate, not an appraisal. Check sold listings before big buys.</p>
        ${st.running ? '' : '<button type="button" class="btn ghost gr-one" data-gi="one">Only one piece? Read the photo as one</button>'}`;
      if (endHtml !== end) $('.gr-end').innerHTML = endHtml = end;
      api.select(st.sel, false);
    },
    select(id, scroll = true) {
      for (const [k, r] of rows) r.li.classList.toggle('sel', k === id);
      const r = rows.get(id);
      if (r && scroll) r.li.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    },
    focusRow(id) { const b = rows.get(id)?.li.querySelector('[data-gi]'); (b || $('.gr-title')).focus({ preventScroll: true }); },
  };
  return api;
}
