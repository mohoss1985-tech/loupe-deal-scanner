// ui/collection.js (Builder A). Saved pieces with total, verdicts, remove + Undo (§4.5). Keeps every v1 collection feature.
import { esc, fmt } from '../lib/util.js';
import { loadSettings } from '../lib/settings.js';
import { uiIcon, uiMoney, VERDICT_META, rangeText, titleParts } from './hud.js';

function colThumb(r) {
  if (r.thumb) return `<img src="${esc(r.thumb)}" alt="" loading="lazy" width="56" height="56">`;
  if (r.img && TARGET === 'artifact') return `<img src="/_blob/${esc(r.img)}" alt="" loading="lazy" width="56" height="56">`; // v1 asset thumbnails
  return `<span class="ph" aria-hidden="true">${esc((r.category || '?')[0].toUpperCase())}</span>`;
}

const COL_TIPS = `<details class="tips"><summary>Photo tips for watches, notes and coins ${uiIcon('chevron-down')}</summary>
  <div class="tipgrid">
    <div><h3>Watches</h3><ul><li>Dial straight on, no glare</li><li>Case back, and movement if you can open it</li><li>Reference and serial between the lugs</li><li>Mention box, papers, service history</li></ul></div>
    <div><h3>Banknotes</h3><ul><li>Front and back, flat, in daylight</li><li>Keep the serial number readable</li><li>Show folds, tears, pinholes honestly</li><li>Star or replacement notes are worth more</li></ul></div>
    <div><h3>Coins</h3><ul><li>Obverse and reverse, on a dark cloth</li><li>Date and mint mark in focus</li><li>Never clean a coin before selling</li><li>High grades need a professional slab</li></ul></div>
  </div></details>`;

/** renderCollection(rootEl, store, {onOpen(row)}) -> {refresh()} */
export function renderCollection(rootEl, store, { onOpen = () => {} } = {}) {
  function paint() {
    const rows = store.list();
    const s = loadSettings();
    const totals = typeof store.totals === 'function' ? store.totals() : { [s.currency]: store.total(s.currency) };
    const curs = Object.keys(totals);
    const main = curs.includes(s.currency) ? s.currency : (curs[0] || s.currency);
    const others = curs.filter((c) => c !== main);
    const toBuy = rows.filter((r) => r.deal?.verdict === 'BUY').length;
    const priced = rows.filter((r) => r.value_mid != null || r.value_low != null).length;
    const asked = rows.reduce((t, r) => t + ((r.currency || 'USD') === main && r.ask != null ? +r.ask : 0), 0);

    rootEl.innerHTML = `<div class="page-in">
      <div class="pagebar"><a class="btn ghost backbtn" href="#camera">${uiIcon('chevron-left')}Camera</a></div>
      <h1 class="page-h1">Collection</h1>
      ${rows.length ? `<div class="totalcard">
          <div><small>${priced < rows.length ? `Resale value of the ${priced} priced ${priced === 1 ? 'piece' : 'pieces'}` : 'Resale value, middle estimates'}</small><b>${esc(uiMoney(totals[main] || 0, main))}</b>
          ${others.length ? `<span class="alt">+ ${others.map((c) => esc(uiMoney(totals[c], c))).join(' + ')}</span>` : ''}</div>
          <div style="text-align:right"><small>${rows.length} ${rows.length === 1 ? 'piece' : 'pieces'}${priced < rows.length ? `, ${rows.length - priced} without a price` : ''}${toBuy ? `, ${toBuy} to buy` : ''}</small>
          ${asked ? `<span class="alt">Asked ${esc(uiMoney(asked, main))} in total</span>` : ''}</div>
        </div>
        <ul class="colist">${rows.map((r) => {
          const v = r.deal?.verdict && VERDICT_META[r.deal.verdict], t = titleParts(r);
          return `<li class="corow" data-id="${esc(r.id)}">
            <button type="button" class="open" data-open="${esc(r.id)}" aria-label="Open ${esc(r.name || 'piece')}">${colThumb(r)}<span class="ci">
              <b>${esc(t.title)}</b>
              <small${r.value_low == null && r.value_mid == null ? ' class="none"' : ''}>${esc(r.value_low == null && r.value_mid == null ? 'No price found' : r.price_basis === 'face_value' ? rangeText(r.value_low, r.value_high, r.currency).replace(/^≈ /, '') : rangeText(r.value_low, r.value_high, r.currency))}</small>
              <small>${v ? `<span class="mini ${r.deal.verdict}">${uiIcon(v.icon)}${esc(v.word)}</span>` : esc(t.sub)}${r.ask != null ? `${v || t.sub ? ', ' : ''}asked ${esc(uiMoney(r.ask, r.currency))}` : ''}</small></span></button>
            <button type="button" class="btn ghost rm" data-rm="${esc(r.id)}" aria-label="Remove ${esc(r.name || 'piece')}">${uiIcon('trash')}</button>
          </li>`;
        }).join('')}</ul>`
      : `<div class="empty" style="margin-top:16px"><b>Nothing saved yet.</b><p>Scan a piece and tap Save. It shows up here with its estimate and verdict.</p>
          <a class="btn pri" href="#camera">${uiIcon('camera')}Open camera</a></div>`}
      <p class="savenote">${store.mode === 'db' ? 'Saved pieces stay private to you, on every device.' : 'Saved pieces stay in this browser only.'}</p>
      ${COL_TIPS}
      <p class="footnote">Estimates come from photos and public sold listings. They are not a certified appraisal: authenticate anything valuable with a specialist (watchmaker, PCGS/NGC, PMG) before buying or selling.</p>
    </div>`;

    rootEl.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => {
      const r = store.list().find((x) => x.id === b.dataset.open);
      if (r) onOpen(r);
    }));
    rootEl.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.rm;
      const row = store.list().find((x) => x.id === id);
      try {
        await store.remove(id);
        document.dispatchEvent(new CustomEvent('loupe:toast', { detail: {
          text: 'Removed.', action: 'Undo', ms: 5000,
          onAction: async () => { if (row) { const { thumb, ...rest } = row; await store.save(rest, thumb); } },
        } }));
      } catch {
        document.dispatchEvent(new CustomEvent('loupe:toast', { detail: { text: "Couldn't remove it. Try again." } }));
      }
    }));
  }
  const off = store.onChange(() => { if (rootEl.isConnected && !rootEl.closest('[hidden]')) paint(); });
  paint();
  return { refresh: paint, destroy: off };
}
