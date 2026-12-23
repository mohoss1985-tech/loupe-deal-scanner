// ui/sheet.js. The one surface from shutter to verdict (v2.7): scanning steps, result, errors, and the host of the group list.
// Peek is measured, not guessed: it always ends after the price and its source. Everything else is a fold whose headline
// already gives the answer, so the sheet can be read standing up. Emits bubbling 'loupe:*' events for main.js.
import { esc, fmt, clamp } from '../lib/util.js';
import { FEES } from '../lib/deal.js';
import { watchReference, wrYears } from '../lib/watchref.js';
import { uiIcon, uiMoney, stampHtml, verdictLine, rangeText, CHECK_META, UI_ERR_TEXT, titleParts, condShort, placeName, uiDay } from './hud.js';

const SHEET_FULL = 0.92;

function sheetList(a) { return `<ul class="bul">${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`; }

/** A detail section. The headline on the right answers the question; opening it gives the evidence. */
function foldHtml(title, head, inner, { open = false, id = '', cls = '', tone = '' } = {}) {
  return `<details class="fold ${cls}"${id ? ` id="${id}"` : ''}${open ? ' open' : ''}><summary><h3>${esc(title)}</h3>${head ? `<span class="fold-a ${tone}">${esc(head)}</span>` : ''}${uiIcon('chevron-down')}</summary><div class="fold-in">${inner}</div></details>`;
}
/** Short facts as a grid of value over label (weight, size, jewels…). */
function specsHtml(rows, cls = '') {
  const l = rows.filter(([, v]) => v !== '' && v != null);
  return l.length ? `<dl class="specs ${cls}">${l.map(([k, v]) => `<div${String(v).length > 22 ? ' class="wide"' : ''}><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '';
}

/** Range bar §3.6: brass low–high, ink tick at mid, verdict diamond at the asking price. */
export function rangeBarHtml(a, deal) {
  const lo = a.value_low, hi = a.value_high, mid = a.value_mid, c = a.currency;
  if (lo == null || hi == null) return '';
  const ask = a.ask;
  const min = Math.min(lo, ask ?? lo), max = Math.max(hi, ask ?? hi);
  const span = max - min || 1;
  const pos = (v) => clamp(((v - min) / span) * 100, 0, 100);
  let note = '';
  if (ask != null && ask < lo) note = `Asking ${uiMoney(ask, c)}, below range`;
  else if (ask != null && ask > hi) note = `Asking ${uiMoney(ask, c)}, above range`;
  else if (ask != null) note = `Asking ${uiMoney(ask, c)}, inside the range`;
  const v = deal?.verdict || 'none';
  return `<div class="range" role="img" aria-label="Resale range ${esc(uiMoney(lo, c))} to ${esc(uiMoney(hi, c))}, likely ${esc(uiMoney(mid, c))}${note ? '. ' + esc(note) : ''}">
    <div class="range-track">
      <span class="range-seg" style="left:${pos(lo)}%;width:${pos(hi) - pos(lo)}%"></span>
      ${mid != null ? `<span class="range-mid" style="left:${pos(mid)}%"></span>` : ''}
      ${ask != null ? `<span class="range-ask ${v}" style="left:${pos(ask)}%"></span>` : ''}
    </div>
    <div class="range-lbl" aria-hidden="true"><span>${esc(uiMoney(min, c))}</span><span>${esc(uiMoney(max, c))}</span></div>
    ${note ? `<p class="range-note" aria-hidden="true">${esc(note)}</p>` : ''}
  </div>`;
}

const SHEET_GRADE_NAME = { g: 'Good', vg: 'Very good', f: 'Fine', vf: 'Very fine', xf: 'Extremely fine', au: 'About uncirculated', unc: 'Uncirculated' };

/** Where the price comes from, right under the figure, with its source link (audit P1-7, "no figure without a source"). */
export function basisLineHtml(a) {
  if (!a) return '';
  const pb = a.price_basis, m = a.market, n = (k, one, many) => `${k ?? ''} ${k === 1 ? one : many}`.trim();
  let tone = 'ok', text = '';
  const links = [];
  if (a.illustrative) { tone = 'warn'; text = 'Sample figures, illustrative'; }
  else if (pb === 'face_value') text = 'Everyday coin, worth its face value';
  else if (pb === 'catalogue') {
    const g = a.grade_prices?.price_grade || a.grade_prices?.grade || a.catalogue?.grade;
    text = `Price guide${g ? `, grade ${String(g).toUpperCase()}` : ''}, not a sale`;
  } else if (pb === 'asking_listings') { text = `${n(a.comps?.n, 'asking price', 'asking prices')}, lowered 15 %`; if (a.comps?.source?.url) links.push([a.comps.source.url, 'eBay']); }
  else if (pb === 'none' && m?.status === 'few') { tone = 'mute'; text = 'Too few matching prices for a range'; }
  else if (pb === 'none') { tone = 'mute'; text = a.value_mid == null ? '' : 'No price found yet'; }
  else if (pb === 'sold_listings') { text = `From ${n(a.sources?.length || 'live', 'web source', 'web sources')}`; if (a.sources?.[0]) links.push([a.sources[0].url, 'Source']); }
  else if (pb === 'model_estimate') { tone = 'warn'; text = 'Model estimate, no live prices'; }
  else if (pb === 'market_sold') text = `${n(m?.n, 'dated sale', 'dated sales')} of this watch`;
  else if (pb === 'market_asking') text = `${n(m?.n, 'asking price', 'asking prices')} (not sold), lowered 15 %`;
  else if (pb === 'market_guide') text = 'Web price guide, not sales';
  if ((pb === 'catalogue' || pb === 'face_value') && a.catalogue?.url) links.push([a.catalogue.url, 'Numista']);
  if (/^market_/.test(pb || '')) for (const x of m?.sources || []) if (x.used !== false && links.length < 2 && !links.some((l) => l[1] === x.site)) links.push([x.url, x.site]);
  if (!text) return '';
  const all = /^market_/.test(pb || '') && m?.sources?.length > 2 ? `<button type="button" class="ps-all" data-act="allsources">All ${m.sources.length}</button>` : '';
  return `<div class="basisline ${tone}"><p>${esc(text)}</p>${links.length || all ? `<p class="bl-links">${links.map(([u, l]) => sheetExt(u, l)).join('')}${all}</p>` : ''}</div>`;
}

/** v2.5 key numbers under the verdict. Never "Pay up to 0 $": no asking price -> no "Pay up to"; face value -> "Pay no
 * more than face value"; resale below fees + shipping -> say it is not worth flipping. */
export function keyNumsHtml(a, deal) {
  const c = a.currency;
  let left = '';
  if (a.price_basis === 'face_value' && a.face_value) left = `<div><small>Pay no more than face value</small><b>${esc(uiMoney(a.face_value.value, a.face_value.currency || c))}</b></div>`;
  else if (a.value_mid != null && deal?.max_pay != null && deal.max_pay <= 0) left = `<div class="kn-note"><small>To resell</small><b class="kn-txt">Not worth flipping</b><small>Fees and shipping eat the resale</small></div>`;
  else if (a.ask != null && deal?.max_pay != null) left = `<div><small>Pay up to</small><b>${esc(uiMoney(deal.max_pay, c))}</b></div>`;
  const lo = a.value_low ?? a.value_mid;
  return `<div class="keynums"><div><small>Resale</small><b${lo == null ? ' class="kn-txt"' : ''}>${lo == null ? 'No price found' : esc(a.price_basis === 'face_value' ? rangeText(a.value_low, a.value_high, c).replace(/^≈ /, '') : rangeText(a.value_low, a.value_high, c))}</b></div>${left}</div>`;
}

/** v2.5 explicit currency: prices stay in the piece's own currency; a conversion always names its rate and source. */
export function fxNoteHtml(a) {
  const out = [];
  const fx = a?.fx;
  if (fx && fx.rate > 0 && a.value_mid != null && fx.from === a.currency) {
    out.push(`≈ ${uiMoney(Math.round(a.value_mid * fx.rate * 100) / 100, fx.to)} at 1 ${fx.from} = ${fx.rate.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')} ${fx.to} (${fx.source || 'ECB'}${fx.date ? ', ' + fx.date : ''})`);
  }
  const ac = a?.ask_converted;
  if (ac && ac.rate) out.push(`Your asking ${uiMoney(ac.value, ac.currency)} = ${uiMoney(a.ask, a.currency)} at that rate`);
  else if (ac) out.push(`Asking ${uiMoney(ac.value, ac.currency)} not compared: no exchange rate to ${a.currency} right now. Type it in ${a.currency}.`);
  return out.length ? `<p class="fxnote">${out.map((t) => `<span>${esc(t)}</span>`).join('')}</p>` : '';
}

/** v2.5 "Year: 2008 or 2003? Tap to confirm" chips (+ Other). Shown only while the year is unsure. */
export function yearCheckHtml(a) {
  const yc = a?.year_check;
  if (!yc || !yc.options?.length) return '';
  const why = yc.suspect === 'sets_only' ? ' That year was only struck for collector sets, so the date was probably misread.' : '';
  const price = a.value_mid != null && yc.same ? ` Same price for ${yc.options.join(' and ')}.` : (a.value_mid == null ? ' Price after you confirm.' : '');
  return `<div class="yearchk" role="group" aria-label="Confirm the year">
    <p><b>${esc(yc.options.join(' or '))}?</b> Tap the year stamped on the coin.${esc(why + price)}</p>
    <div class="yc-chips">${yc.options.map((y) => `<button type="button" class="btn yc-chip" data-year="${esc(y)}">${esc(y)}</button>`).join('')}<button type="button" class="btn ghost yc-chip" data-year-other>Other</button></div>
    <form class="yc-other" data-year-form hidden><input name="year" inputmode="numeric" maxlength="4" placeholder="Year on the coin" aria-label="Year on the coin" autocomplete="off"><button class="btn" type="submit">Use</button></form>
  </div>`;
}

const SHEET_FIELD_WORD = { read: 'read from the photo', confirmed: 'confirmed by you', unsure: 'not sure, please confirm', matched: 'catalogue match', picked: 'picked by you', none: 'not readable' };
/** v2.5 provenance: what came from the photo reader (read) vs confirmed by the user vs the catalogue. */
export function readFieldsHtml(a) {
  const f = a?.fields;
  if (!f) return '';
  const row = (label, x) => {
    if (!x) return '';
    const val = x.status === 'unsure' ? (x.options || []).join(' or ') + '?' : (x.value ?? '—');
    const pct = x.status === 'read' && x.confidence != null ? `, ${Math.round(x.confidence * 100)} % sure` : '';
    return `<dt>${esc(label)}</dt><dd><b>${esc(val)}</b> <small class="fs-${esc(x.status)}">${esc((SHEET_FIELD_WORD[x.status] || x.status) + pct)}</small></dd>`;
  };
  return `<dl class="readfields">${row('Year', f.year)}${row('Country', f.country)}${row('Type', f.denomination)}</dl>`;
}

const SHEET_KIND_WORD = { sold: 'sold', asking: 'asking', guide: 'guide', search: 'search' };
function sheetDay(t) { return t ? uiDay(t) : ''; }
function sheetExt(url, label, cls = '') {
  return `<a href="${esc(url)}" target="_blank" rel="noopener"${cls ? ` class="${cls}"` : ''}>${esc(label)}${uiIcon('external')}</a>`;
}

function sheetSourceRow(s, full = false) {
  const sim = s.match === 'similar' ? ', same caliber, other reference' : '';
  const house = String(s.title || '').match(/^Sold at (.+)/)?.[1]; // auction lots: the day and the house, then the site that lists them
  const day = s.date ? uiDay(s.date) : '';
  const where = house ? `${house}, ${s.site}` : s.site || s.title;
  return `<li><a href="${esc(s.url)}" target="_blank" rel="noopener"><b class="num">${esc(uiMoney(s.price, s.currency))}</b><span class="ps-kind ${esc(s.kind)}">${esc(SHEET_KIND_WORD[s.kind] || s.kind)}</span><span class="ps-site">${esc(where)}${full ? `<small>${esc([day, house ? '' : s.title, sim.slice(2), s.used === false ? 'not in the range' : ''].filter(Boolean).join(', '))}</small>` : day || sim ? `<small>${esc(day + sim)}</small>` : ''}</span>${uiIcon('external')}</a></li>`;
}

const SHEET_LEFT_OUT = { other_model: 'other watches', other_caliber: 'other calibers', other_era: 'other periods', other_item: 'clocks', part: 'parts', duplicate: 'duplicates', outlier: 'far-off prices', open_bid: 'open bids', estimate: 'estimates', old_sale: 'old sales', forum: 'forum posts', copy: 'copies', guide: 'price guides', summary: 'overview pages', currency: 'other currencies' };
/** v2.6 "29 used, 24 left out (other watches, parts)". Shipping costs, discounts and the like are not listings: not counted. */
export function marketCountText(m) {
  if (!m?.rejected_reasons) return '';
  const left = Object.entries(m.rejected_reasons).filter(([k]) => SHEET_LEFT_OUT[k]).sort((a, b) => b[1] - a[1]);
  const n = left.reduce((x, [, c]) => x + c, 0);
  return `${m.n ? `${m.n} used` : 'None used'}${n ? `, ${n} left out (${left.slice(0, 3).map(([k]) => SHEET_LEFT_OUT[k]).join(', ')})` : ''}`;
}

/** One short line naming the price basis, used in "How we got" (deal math) and the share text. */
export function priceSourceLabel(a) {
  const pb = a?.price_basis, m = a?.market;
  if (pb === 'catalogue') return `Numista catalogue guide, grade ${String(a.grade_prices?.price_grade || a.grade_prices?.grade || a.catalogue?.grade || '').toUpperCase() || '—'}`;
  if (pb === 'face_value') return 'Face value (legal tender)';
  if (pb === 'asking_listings') return `${a.comps?.n ?? ''} eBay asking prices, lowered 15 %`;
  if (pb === 'market_sold') return `${m?.n} dated sales found on the web (median)`;
  if (pb === 'market_asking') return `${m?.n} asking prices found on the web, lowered 15 %`;
  if (pb === 'market_guide') return 'Web price guide (not sales)';
  if (pb === 'sold_listings') return 'Live web sources';
  return 'Model estimate';
}

/** The evidence behind the price: the first listings with sold or asking, how many were used and left out, and the day. */
export function priceSourceHtml(a) {
  if (!a || a.engine !== 'precise') return '';
  const cat = a.catalogue, m = a.market, pb = a.price_basis;
  const day = sheetDay(cat?.checked_at || m?.checked_at || a.comps?.checked_at);
  const when = day ? `checked ${day}` : '';
  const facts = (...l) => { const x = l.filter(Boolean); return x.length ? `<p class="ps-facts">${x.map((t) => `<span>${esc(t[0].toUpperCase() + t.slice(1))}</span>`).join('')}</p>` : ''; };
  const search = (l) => (l.length ? `<p class="ps-search"><span>Check it yourself</span>${l.map((x) => sheetExt(x.url, x.site === 'eBay' ? 'eBay sold' : x.site)).join('')}</p>` : '');
  if ((pb === 'catalogue' || pb === 'face_value') && cat?.url) {
    return `<div class="psrc" data-src="numista"><p>${sheetExt(cat.url, `Numista: ${cat.title}`)}</p>${facts(pb === 'face_value' ? 'Face value (legal tender)' : 'Catalogue guide, not a sale', when)}</div>`;
  }
  if (pb === 'asking_listings' && a.comps?.source?.url) {
    return `<div class="psrc"><p>${sheetExt(a.comps.source.url, `eBay: ${a.comps.n} live listings`)}</p>${facts('Asking prices, not sold', when)}</div>`;
  }
  if (m && (m.status === 'ok' || m.status === 'few') && m.sources?.length) {
    const few = m.status === 'few', k = m.found ?? m.sources.length;
    return `<div class="psrc" data-src="${few ? 'market-few' : 'market'}"><p class="ps-head">${esc(few ? `${k} matching price${k === 1 ? '' : 's'}, no range` : m.basis_label || 'web prices')}</p>
      ${few && m.message ? `<p class="ps-note">${esc(m.message)}</p>` : ''}
      <ul class="ps-list">${m.sources.slice(0, 3).map((x) => sheetSourceRow(x)).join('')}</ul>
      ${m.sources.length > 3 ? `<button type="button" class="ps-all" data-act="allsources">See all ${m.sources.length} sources</button>` : ''}
      ${few ? search((m.search_links || []).slice(0, 3)) : ''}
      ${facts(marketCountText(m), m.fx_note, when)}</div>`;
  }
  if (m && m.status !== 'ok') {
    return `<div class="psrc none" data-src="market-none"><p class="ps-head">No live prices found</p>
      ${m.reason && m.reason !== 'none' && m.message ? `<p class="ps-note">${esc(m.message)}</p>` : ''}
      ${search((m.search_links || []).slice(0, 3))}${facts(when)}</div>`;
  }
  return '';
}

const sheetNum = (n) => Number(n).toLocaleString('en', { maximumFractionDigits: 2 });

/** v2.6 what the metal is worth: a floor, not a price. Weight and fineness from Numista, spot price with its day. */
export function meltHtml(a) {
  const x = a?.melt;
  if (!x?.value) return '';
  const over = a.value_mid != null && a.currency === x.currency && x.value > a.value_mid;
  const val = x.value < 100 ? new Intl.NumberFormat(undefined, { style: 'currency', currency: x.currency }).format(x.value) : uiMoney(x.value, x.currency);
  return foldHtml(`${x.metal[0].toUpperCase() + x.metal.slice(1)} value`, val, `<p>${over ? 'Higher than the catalogue price today, so treat it as the floor.' : 'What the metal alone is worth today: a floor, not a sale price.'}</p>
    <p class="ps-note">${esc(`${sheetNum(x.weight)} g at ${sheetNum(x.fineness * 1000)}/1000 is ${sheetNum(x.fine_grams)} g of ${x.metal}, at $${sheetNum(x.spot.usd_oz)} per ounce.`)}</p>
    <p class="ps-search">${sheetExt(x.source.url, x.source.name)}<span>${esc(sheetDay(x.spot.at))}, rate ${esc(x.fx.source)}</span></p>`, { cls: 'melt' });
}

/** v2.6 catalogue facts that help to check the piece in the hand: weight, size, metal, when it left circulation. */
export function coinFactsHtml(cat) {
  const mints = cat.mint_status === 'unread' && cat.mints?.length > 1;
  const rows = [
    ['Weight', cat.weight ? `${sheetNum(cat.weight)} g` : ''],
    ['Diameter', cat.size ? `${sheetNum(cat.size)} mm` : ''],
    ['Thickness', cat.thickness ? `${sheetNum(cat.thickness)} mm` : ''],
    ['Made', cat.min_year ? (cat.max_year && cat.max_year !== cat.min_year ? `${cat.min_year} to ${cat.max_year}` : String(cat.min_year)) : ''],
    ['Mint', mints ? '' : cat.issue?.mint_letter],
    ['Mintage', cat.issue?.mintage && !mints ? Number(cat.issue.mintage).toLocaleString('en') : ''],
    ['Metal', cat.composition],
    ['Legal tender', cat.demonetized ? `No${cat.demonetized_on ? `, ended ${sheetDay(cat.demonetized_on)}` : ''}` : ''],
    ['Series', cat.series], ['Engraver', cat.engravers?.join(', ')], ['Catalogue numbers', cat.references?.join(', ')],
  ];
  const grid = specsHtml(rows, 'coin-facts');
  if (!grid) return '';
  const head = [cat.weight ? `${sheetNum(cat.weight)} g` : '', cat.size ? `${sheetNum(cat.size)} mm` : ''].filter(Boolean).join(', ');
  return foldHtml('Check it in your hand', head, `${mints ? `<p class="tipline">${uiIcon('search')}<span>Look for the small mint letter: ${esc(cat.mints.join(', '))}. The price shown is for ${esc(cat.issue?.mint_letter || 'the most common one')}.</span></p>` : ''}${grid}`);
}

/** v2.6 sourced facts about the maker, the movement and the reference. Works for every engine and for saved pieces. */
export function watchRefHtml(a) {
  if (!a || a.category !== 'watch') return '';
  const c = a.clues || {};
  const w = watchReference({ brand: c.maker || a.maker_or_issuer, model: c.watch_model, name: a.name, ref: c.reference || a.reference, caliber: c.caliber, era: c.era || a.year_or_period });
  if (!w) return '';
  const src = (x) => `<a class="wr-src" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}${uiIcon('external')}</a>`;
  const list = (xs) => `<ul class="wr-list">${xs.map((x) => `<li><p>${esc(x.text)}</p>${src(x.src)}</li>`).join('')}</ul>`;
  const k = w.caliber, f = w.reference;
  const beat = k?.vph ? `${k.vph.toLocaleString('en')} ${k.type === 'quartz' ? 'Hz' : 'per hour'}` : '';
  const read = `<p class="ps-note">Pages read ${esc(sheetDay(w.checked))}. Compare with the watch in your hand.</p>`;
  return `${w.conflicts.length ? `<ul class="wr-list wr-warn">${w.conflicts.map((x) => `<li>${uiIcon('triangle-alert', 'b')}<div><p>${esc(x.text)}</p>${src(x.src)}</div></li>`).join('')}</ul>` : ''}
    ${w.flags.length ? foldHtml('Look out for', w.flags.length > 1 ? `${w.flags.length} points` : '', list(w.flags), { open: true }) : ''}
    ${f ? foldHtml('Reference', f.ref, `<p>${esc(`${f.name}, caliber ${f.caliber}, ${f.years[1] ? `${f.years[0]} to ${f.years[1]}` : f.years[0]}. ${f.text}`)}</p>${src(f.src)}`) : ''}
    ${k ? foldHtml('Movement', `${k.maker} ${k.caliber}`, `${specsHtml([['Winding', k.type], ['Jewels', k.jewels], ['Beats', beat], ['Runs for', k.reserve_h ? `about ${k.reserve_h} h` : ''], ['Diameter', k.diameter_mm ? `${k.diameter_mm} mm` : ''], ['Made', wrYears(k.years)]])}<p>${esc(k.note)}</p>${src(k.src)}`) : ''}
    ${w.dating.length ? foldHtml('How to date it', '', list(w.dating)) : ''}
    ${w.facts.length ? foldHtml(w.brand ? `About ${w.brand.name}` : 'About the maker', w.brand?.country || '', list(w.facts) + read) : ''}`;
}

/** Precise engine block: catalogue match, prices by grade, metal value, facts to check, eBay listings. Empty for other engines. */
export function preciseHtml(a) {
  if (!a || a.engine !== 'precise') return '';
  const out = [];
  const cat = a.catalogue, gp = a.grade_prices, comps = a.comps;
  if (cat) {
    const issue = cat.issue, mintUnread = cat.mint_status === 'unread';
    const meta = [placeName(cat.issuer), issue?.year, issue?.mint_letter && !mintUnread ? `mint ${issue.mint_letter}` : ''].filter(Boolean).join(', ');
    const im = (u, side) => (u ? `<img src="${esc(u)}" alt="Catalogue picture, ${side}" width="64" height="64" loading="lazy" referrerpolicy="no-referrer">` : '');
    out.push(`<section class="sec cat-id">
      <div class="cat-imgs">${im(cat.obverse_thumbnail, 'obverse')}${im(cat.reverse_thumbnail, 'reverse')}</div>
      <div>${cat.exact ? `<p class="cat-exact">${uiIcon('check', 'b')}Exact match${issue?.year ? `, ${esc(issue.year)} issue` : ''}</p>` : '<h3 class="lbl">Catalogue match</h3>'}${cat.exact && titleParts(a).title === cat.title ? '' : `<p><b>${esc(cat.title)}</b></p>`}${meta && !(cat.exact && titleParts(a).title === cat.title) ? `<p class="ps-note">${esc(meta)}</p>` : ''}${cat.exact && cat.why ? `<p class="ps-note">Told apart by: ${esc(cat.why)}</p>` : ''}</div>
    </section>`);
  }
  if (a.face_value?.value != null && a.price_basis !== 'face_value') {
    const fv = uiMoney(a.face_value.value, a.face_value.currency || a.currency);
    out.push(foldHtml('Face value', fv, '<p>The catalogue price for your grade is higher than face value, so Loupe uses the catalogue price.</p>'));
  }
  if (gp?.prices?.length) {
    const mine = gp.prices.find((p) => p.grade === gp.grade);
    out.push(foldHtml('Price by grade', mine ? `${mine.grade.toUpperCase()} ${uiMoney(mine.price, gp.currency)}` : '', `<table class="grades">
      <caption class="vh">Price by grade, ${esc(gp.currency)}</caption>
      <thead class="vh"><tr><th scope="col">Grade</th><th scope="col">Catalogue price</th></tr></thead>
      <tbody>${gp.prices.map((p) => {
        const on = p.grade === gp.grade;
        return `<tr${on ? ' class="on" aria-current="true"' : ''}><th scope="row"><b>${esc(p.grade.toUpperCase())}</b><span class="gname">${esc(SHEET_GRADE_NAME[p.grade] || '')}</span>${on ? '<span class="yours">Yours</span>' : ''}</th><td>${esc(uiMoney(p.price, gp.currency))}</td></tr>`;
      }).join('')}</tbody></table>
      <p class="ps-search">${cat?.url ? sheetExt(cat.url, 'Numista') : '<span>Numista price guide</span>'}<span>${esc([gp.currency, cat?.checked_at ? `checked ${sheetDay(cat.checked_at)}` : ''].filter(Boolean).join(', '))}</span></p>`, { open: a.price_basis === 'catalogue' }));
  } else if (cat) out.push('<p class="sec ps-note">Numista has no prices for this issue yet.</p>');
  if (a.melt?.value) out.push(meltHtml(a));
  if (cat) out.push(coinFactsHtml(cat));
  if (comps) {
    out.push(foldHtml('Live listings', comps.median != null ? `median ${uiMoney(comps.median, comps.currency)}` : String(comps.n), `<p>${esc(comps.n)} asking prices, not sold${comps.low != null ? `: ${esc(uiMoney(comps.low, comps.currency))} to ${esc(uiMoney(comps.high, comps.currency))}` : ''}.</p>
      ${comps.items?.length ? `<ul class="ps-list full">${comps.items.map((it) => `<li><a href="${esc(it.url)}" target="_blank" rel="noopener"><b class="num">${esc(uiMoney(it.price, it.currency))}</b><span class="ps-site">${esc(it.title)}${it.condition ? `<small>${esc(it.condition)}</small>` : ''}</span>${uiIcon('external')}</a></li>`).join('')}</ul>` : ''}
      <p class="ps-note">Source: eBay${comps.marketplace ? ` (${esc(comps.marketplace)})` : ''}${comps.checked_at ? `, checked ${esc(sheetDay(comps.checked_at))}` : ''}.</p>`));
  }
  return out.join('\n');
}

/** Full source list (bottom of the sheet). Market sources show price, sold/asking and date; searches are labelled as searches. */
export function sourcesListHtml(a) {
  const m = a?.market;
  if (m) {
    const rows = (m.sources || []).map((s) => sheetSourceRow(s, true)).join('');
    const extra = (a.sources || []).filter((s) => !(m.sources || []).some((x) => x.url === s.url));
    return `${rows ? `<ul class="ps-list full">${rows}</ul>` : '<p class="muted">No live prices found for this model.</p>'}
      ${extra.length ? `<ul class="src">${extra.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a></li>`).join('')}</ul>` : ''}
      ${m.search_links?.length ? `<p class="ps-search"><span>Search it yourself</span>${m.search_links.map((l) => sheetExt(l.url, l.title)).join('')}</p>` : ''}
      <p class="ps-note">${esc([m.provider ? `Found by ${m.provider}` : '', m.checked_at ? `checked ${sheetDay(m.checked_at)}` : ''].filter(Boolean).join(', '))}</p>`;
  }
  return a?.sources?.length ? `<ul class="src">${a.sources.slice(0, 8).map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a></li>`).join('')}</ul>` : `<p class="muted">No live sources for this answer. Treat the range as a model estimate.</p>`;
}

const SHEET_ENGINE = { demo: 'Sample results', precise: 'Precise (Numista and web prices)', claude: 'Claude', gemini: 'Gemini', openrouter: 'OpenRouter' };

function sheetAskForm(a, { label, btn, cls }) {
  return `<form class="inlineask ${cls}" data-form="ask"><label class="askbox"><span class="ask-l">${label}</span><span class="cur" aria-hidden="true">${esc(sheetCurSymbol(a.currency))}</span><input name="ask" inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${a.ask ?? ''}"></label><button class="btn ${cls === 'first' ? 'pri' : ''}" type="submit">${btn}</button></form>`;
}

function sheetHeadHtml(a) {
  const t = titleParts(a);
  return `<header class="sh-head"><h2 class="sh-title" tabindex="-1">${esc(t.title)}</h2>${t.sub ? `<p class="sh-sub">${esc(t.sub)}</p>` : ''}</header>`;
}

/** What must be readable without touching the sheet: name, verdict or price field, resale, source. */
export function peekHtml(a, deal) {
  const v = deal?.verdict, c = a.currency, priced = a.value_mid != null;
  const small = v && v !== 'CANT_TELL' && a.ask != null ? `Asking ${uiMoney(a.ask, c)}` : ''; // the line below says why
  return `<div class="sheet-peek">
    ${sheetHeadHtml(a)}
    ${v ? stampHtml(v, small) : ''}
    ${v && v !== 'BUY' ? `<p class="verline">${esc(verdictLine(deal, a))}</p>` : ''}
    ${yearCheckHtml(a)}
    ${priced || !priceSourceHtml(a) ? `<div class="ticket">${keyNumsHtml(a, deal)}${basisLineHtml(a)}</div>` : ''}
    ${priced && (v == null || a.ask == null) && a.price_basis !== 'face_value' ? sheetAskForm(a, { label: 'Asking price', btn: 'Get verdict', cls: 'first' }) : ''}
    ${!priced && priceSourceHtml(a) ? `<div class="ticket">${priceSourceHtml(a)}</div>` : ''}
  </div>`;
}

export function detailHtml(a, deal, opts = {}) {
  const c = a.currency, checks = a.checks || [], priced = a.value_mid != null;
  const plat = FEES.platforms[deal?.platform]?.label || 'eBay';
  const roi = deal?.roi == null ? null : Math.round(deal.roi * 100);
  const bad = checks.filter((k) => k.status === 'warn' || k.status === 'fail').length;
  const deals = deal?.max_pay > 0 && a.price_basis !== 'face_value';
  const prices = [['Dealer pays you', a.dealer_buy_price], ['Private sale', a.private_sale_price], ['Shop asking', a.retail_ask_price]].filter(([, v]) => v != null);
  const lists = [['What moves the price', a.value_drivers], ['Check before buying', a.authenticity_checks], ['Where to sell', a.where_to_sell], ['Photos that would help', a.photos_to_add]].filter(([, l]) => l?.length);
  const nSrc = a.market?.sources?.length || a.sources?.length || 0;
  const cond = condShort(a);
  return `
  <p class="disc">Estimate, not an appraisal. Check sold listings before big buys.</p>
  <section class="sec" aria-label="Deal">
    ${a.ask != null || !priced ? sheetAskForm(a, { label: 'Asking price', btn: a.ask != null ? 'Update' : 'Add', cls: 'edit' }) : ''}
    ${deals && a.ask != null ? `<dl class="dealline"><div><dt>Open at</dt><dd>${esc(uiMoney(deal.open_with, c))}</dd></div>${deal.profit != null ? `<div><dt>${deal.profit < 0 ? 'Loss' : 'Profit'}</dt><dd>≈ ${esc(uiMoney(Math.abs(deal.profit), c))}</dd></div>` : ''}${roi != null && roi <= 300 ? `<div><dt>Return</dt><dd>${roi} %</dd></div>` : ''}</dl>` : ''}
    ${rangeBarHtml(a, deal)}
    ${fxNoteHtml(a)}
    ${deal?.hint ? `<p class="hintq">${esc(deal.hint)}</p>` : ''}
    ${a.summary ? `<p class="summary">${esc(a.summary)}</p>` : ''}
    ${a.notice === 'no_credits' ? '<p class="hintq" role="note">Live prices need credits. Showing a model estimate.</p>' : ''}
    ${priced ? priceSourceHtml(a) : ''}
  </section>
  ${deals ? foldHtml('How we got your limit', uiMoney(deal.max_pay, c), `<dl class="maths">
      <dt>Price source</dt><dd>${esc(priceSourceLabel(a)).replace(/ %/g, '&nbsp;%')}</dd>
      <dt>Price used, between low and middle</dt><dd>${esc(uiMoney(deal.basis, c))}</dd>
      <dt>${esc(plat)} fees</dt><dd>${deal.fee_pct != null ? deal.fee_pct.toFixed(1).replace(/\.0$/, '') + ' %' : '—'}</dd>
      <dt>Shipping</dt><dd>${esc(uiMoney(deal.shipping, c))}</dd>
      <dt>You would net</dt><dd>${esc(uiMoney(deal.net, c))}</dd>
      <dt>Target return</dt><dd>${Math.round((deal.target_roi ?? 0.5) * 100)} %</dd>
      <dt>Your limit: net ÷ (1 + return)</dt><dd>${esc(uiMoney(deal.max_pay, c))}</dd></dl>
      <p class="ps-note">Fees checked ${esc(uiDay(FEES.checked))}. Change them in Settings.</p>`, { cls: 'how' }) : ''}
  ${preciseHtml(a)}
  ${checks.length ? foldHtml('Originality', bad ? `${bad} to check` : a.original_pct != null ? `${a.original_pct} %` : '', `${bad && a.original_pct != null ? `<p>${a.original_pct} % original by the checks below.</p>` : ''}<ol class="checks">${checks.map((k, i) => {
      const m = CHECK_META[k.status] || CHECK_META.unknown;
      return `<li><button type="button" data-check="${i}" class="cst-${k.status}" aria-label="Check ${i + 1}: ${esc(k.label)}, ${esc(m.word)}">
        <span class="cnum">${i + 1}</span><span class="ct"><b>${esc(k.label)}</b>${k.note ? `<small>${esc(k.note)}</small>` : ''}</span>${uiIcon(m.icon)}</button></li>`;
    }).join('')}</ol>`, { open: bad > 0, id: 'sh-orig', tone: bad ? 'warn' : 'ok' }) : ''}
  ${a.condition_grade || a.condition_notes?.length || cond ? foldHtml('Condition', cond, `${a.condition_grade ? `<p>${esc(a.condition_grade)}</p>` : ''}${a.condition_notes?.length ? sheetList(a.condition_notes) : ''}`) : ''}
  ${watchRefHtml(a)}
  ${foldHtml('How sure is the name', a.confidence_pct != null ? `${a.confidence_pct} %` : a.confidence || '', `${readFieldsHtml(a)}<dl class="facts">
      ${a.maker_or_issuer ? `<dt>Maker</dt><dd>${esc(placeName(a.maker_or_issuer))}</dd>` : ''}
      ${a.reference ? `<dt>Reference</dt><dd>${esc(a.reference)}</dd>` : ''}
      ${a.year_or_period && !a.fields?.year ? `<dt>Year</dt><dd>${esc(a.year_or_period)}</dd>` : ''}
      ${a.confidence ? `<dt>Confidence</dt><dd>${esc(a.confidence[0].toUpperCase() + a.confidence.slice(1))}</dd>` : ''}
      ${a.engine ? `<dt>Read by</dt><dd>${esc(SHEET_ENGINE[a.engine] || a.engine)}</dd>` : ''}</dl>
      <button type="button" class="btn ghost" data-act="report">${uiIcon('flag')}Report wrong name</button>`)}
  ${prices.length ? foldHtml('Other prices', '', specsHtml(prices.map(([k, v]) => [k, uiMoney(v, c)]))) : ''}
  ${lists.map(([t, l]) => foldHtml(t, l.length > 1 ? String(l.length) : '', sheetList(l))).join('')}
  ${foldHtml('All price sources', nSrc ? String(nSrc) : 'None', sourcesListHtml(a), { id: 'sh-srcsec' })}
  ${foldHtml('Your notes', opts.notes ? 'Added' : '', `<div class="field"><label for="sh-notes">What you know (optional)</label>
      <textarea id="sh-notes" rows="2" placeholder="e.g. box and papers, serviced 2019, serial on back">${esc(opts.notes || '')}</textarea></div>`)}
  ${opts.canSplit ? `<button type="button" class="btn ghost" data-act="split">${uiIcon('layers')}Several pieces in this photo? List them</button>` : ''}
  <p class="disc end">Authenticate anything valuable with a specialist (watchmaker, PCGS/NGC, PMG).</p>`;
}

const SHEET_STEPS = [['name', 'What it is'], ['orig', 'Originality'], ['cond', 'Condition'], ['resale', 'Resale price']];

/** createSheet(rootEl) -> scanning(text), stage(partial), status(text), show(a, deal, opts), error(err, onRetry), host(cls), idle(html),
 *  snap('peek'|'full'), hide(), onSnap(cb), focusCheck(i), top (px of its top edge at peek) */
export function createSheet(rootEl) {
  rootEl.classList.add('sheet');
  rootEl.setAttribute('aria-label', 'Result');
  rootEl.innerHTML = `<button type="button" class="sheet-handle" aria-label="Show all details" aria-expanded="false"><i></i></button><div class="sheet-body" tabindex="-1"></div>`;
  const handle = rootEl.querySelector('.sheet-handle');
  const body = rootEl.querySelector('.sheet-body');
  const mq = matchMedia('(min-width: 960px)');
  let current = 'hidden', cur = null, timer = 0, peekPx = 0, room = 0; // room = px a group's photo needs from the top
  const snapSubs = new Set();
  const fullPx = () => Math.round(SHEET_FULL * innerHeight);
  const barH = () => document.getElementById('actbar')?.offsetHeight || 72;

  /** Peek ends right after the price and its source; a group shows the photo above and at least two rows below. */
  function measure() {
    const p = body.querySelector('.sheet-peek');
    const H = innerHeight;
    const want = rootEl.dataset.kind === 'group' ? Math.max(H * 0.5, H - room) : (p ? p.offsetHeight + 40 + barH() : H * 0.4);
    peekPx = Math.round(clamp(want, H * (rootEl.dataset.kind === 'scan' ? 0.2 : 0.34), H * 0.66));
    return peekPx;
  }
  const heightFor = (s) => (s === 'hidden' ? 0 : s === 'full' ? fullPx() : measure());
  function applySnap(s) {
    current = s;
    const h = heightFor(s);
    rootEl.style.setProperty('--sheet-y', s === 'hidden' ? '100%' : `${fullPx() - h}px`);
    rootEl.style.setProperty('--sheet-cut', s === 'peek' ? `${fullPx() - h}px` : '0px'); // the part of the body below the screen
    handle.setAttribute('aria-expanded', String(s === 'full'));
    handle.setAttribute('aria-label', s === 'full' ? 'Show the photo again' : 'Show all details');
    rootEl.dataset.snap = s;
    snapSubs.forEach((cb) => { try { cb(s); } catch {} });
  }

  // Drag: follows the finger, then settles on the nearest stop (a flick counts more than the distance).
  let drag = null;
  function onDown(e) {
    if (mq.matches || current === 'hidden') return;
    if (e.target.closest('input,textarea,select,a,button:not(.sheet-handle)') || (e.target.closest('summary') && current === 'full')) return;
    if (e.currentTarget === body && (body.scrollTop > 0 || (rootEl.dataset.kind === 'group' && !e.target.closest('.gr-head')))) return;
    drag = { y0: e.clientY, h0: heightFor(current), moved: false, id: e.pointerId, t: e.timeStamp };
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = drag.y0 - e.clientY;
    if (!drag.moved && Math.abs(dy) < 6) return;
    if (!drag.moved && current === 'full' && dy > 0) { drag = null; return; }
    if (!drag.moved) { drag.moved = true; rootEl.classList.add('dragging'); try { e.target.setPointerCapture?.(e.pointerId); } catch {} }
    drag.h = clamp(drag.h0 + dy, peekPx * 0.8, fullPx());
    rootEl.style.setProperty('--sheet-y', `${Math.round(fullPx() - drag.h)}px`);
  }
  function onUp(e) {
    if (!drag) return;
    rootEl.classList.remove('dragging');
    if (drag.moved && drag.h != null) {
      const d = drag.h - drag.h0, fast = Math.abs(d) / Math.max(1, e.timeStamp - drag.t) > 0.5;
      applySnap(fast ? (d > 0 ? 'full' : 'peek') : drag.h > (peekPx + fullPx()) / 2 ? 'full' : 'peek');
      drag.done = true;
      setTimeout(() => { drag = null; }, 0);
      return;
    }
    drag = null;
  }
  for (const el of [handle, body]) el.addEventListener('pointerdown', onDown);
  addEventListener('pointermove', onMove, { passive: true });
  addEventListener('pointerup', onUp);
  addEventListener('pointercancel', onUp);
  handle.addEventListener('click', () => { if (!drag?.done) applySnap(current === 'full' ? 'peek' : 'full'); });
  // a tap on a closed fold at peek opens the sheet as well
  body.addEventListener('focusin', (e) => { if (current === 'peek' && !mq.matches && e.target.closest('.sheet-more') && e.target.matches(':focus-visible')) applySnap('full'); });
  body.addEventListener('click', (e) => { if (e.target.closest('summary') && current === 'peek' && !mq.matches) applySnap('full'); });
  addEventListener('resize', () => { if (current !== 'hidden') applySnap(current); });
  document.fonts?.ready?.then(() => { if (current === 'peek') applySnap('peek'); });
  // a catalogue picture that does not load leaves no broken frame
  body.addEventListener('error', (e) => { if (e.target.matches?.('.cat-imgs img')) e.target.remove(); }, true);

  const fire = (name, detail) => rootEl.dispatchEvent(new CustomEvent('loupe:' + name, { bubbles: true, detail }));
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clearTimer = () => { clearInterval(timer); timer = 0; };
  function kind(k, html) {
    clearTimer();
    rootEl.classList.remove('is-idle');
    rootEl.dataset.kind = k;
    if (html != null) body.innerHTML = html;
    body.scrollTop = 0;
  }

  function wire() {
    body.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.act === 'allsources') {
        const d = body.querySelector('#sh-srcsec');
        if (d) d.open = true;
        applySnap('full');
        d?.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
        d?.querySelector('summary').focus({ preventScroll: true });
        return;
      }
      fire(b.dataset.act, { appraisal: cur?.a, deal: cur?.deal, button: b });
    }));
    body.querySelectorAll('[data-check]').forEach((b) => b.addEventListener('click', () => {
      const i = +b.dataset.check;
      api.focusCheck(i, true);
      if (cur?.a.checks?.[i]?.box_2d) applySnap('peek'); // show it on the photo
      fire('check', { i });
    }));
    body.querySelectorAll('[data-year]').forEach((b) => b.addEventListener('click', () => fire('year', { year: b.dataset.year })));
    body.querySelectorAll('[data-year-other]').forEach((b) => b.addEventListener('click', () => {
      const f = b.closest('.yearchk')?.querySelector('[data-year-form]');
      if (f) { f.hidden = false; if (current === 'peek') applySnap('peek'); f.querySelector('input').focus(); }
    }));
    body.querySelectorAll('[data-year-form]').forEach((f) => f.addEventListener('submit', (e) => {
      e.preventDefault();
      const y = String(f.querySelector('input').value || '').match(/^\s*(1[5-9]\d\d|20\d\d)\s*$/)?.[1];
      if (y) fire('year', { year: y }); else f.querySelector('input').setAttribute('aria-invalid', 'true');
    }));
    body.querySelectorAll('[data-form=ask]').forEach((f) => f.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = parseFloat(String(f.ask.value).replace(/[^\d.,]/g, '').replace(',', '.'));
      if (!Number.isFinite(v)) { f.ask.setAttribute('aria-invalid', 'true'); f.ask.focus(); return; }
      f.ask.blur();
      fire('ask', { ask: v });
    }));
    const n = body.querySelector('#sh-notes');
    if (n) n.addEventListener('change', () => fire('notes', { notes: n.value }));
  }

  const api = {
    /** The empty ticket: the four answers fill in where they will stay. */
    scanning(text) {
      cur = null;
      kind('scan', `<div class="sheet-peek"><header class="sh-head"><p class="sh-title" data-f="name">${esc(text)}</p><p class="sh-sub" role="status" data-f="status"></p></header>
        <ol class="steps-live" hidden>${SHEET_STEPS.slice(1).map(([k, l]) => `<li data-s="${k}"><span>${l}</span><b class="num"><i class="shim"></i></b></li>`).join('')}</ol></div>`);
      applySnap('peek');
    },
    status(text) {
      const el = body.querySelector('[data-f=status]');
      if (el && el.textContent !== text) el.textContent = text || '';
    },
    stage(p = {}) {
      const ol = body.querySelector('.steps-live');
      if (!ol) return;
      if (ol.hidden) { ol.hidden = false; applySnap('peek'); }
      const put = (k, v) => { const b = ol.querySelector(`[data-s=${k}] b`); if (b && b.textContent !== v) { b.textContent = v; b.classList.add('fill'); } };
      const nm = body.querySelector('[data-f=name]');
      if (p.name) { const t = titleParts(p).title; if (nm.textContent !== t) { nm.textContent = t; nm.classList.add('fill'); if (current === 'peek') applySnap('peek'); } }
      if ('original_pct' in p) put('orig', p.original_pct == null ? 'Not checked' : p.original_pct + ' %');
      if ('condition_grade' in p) put('cond', condShort(p) || 'Not graded');
      if ('value_mid' in p) put('resale', p.value_mid == null ? 'None found' : rangeText(p.value_low, p.value_high, p.currency));
    },
    show(a, deal, opts = {}) {
      const was = rootEl.dataset.kind, y = body.scrollTop, open = was === 'result' && cur?.a.id === a.id ? [...body.querySelectorAll('details.fold')].map((d) => d.open) : null;
      cur = { a, deal, opts };
      kind('result', peekHtml(a, deal) + `<div class="sheet-more">${detailHtml(a, deal, opts)}</div>`);
      if (open) { [...body.querySelectorAll('details.fold')].forEach((d, i) => { if (open.length > i) d.open = open[i]; }); body.scrollTop = y; }
      wire();
      applySnap(open && current === 'full' ? 'full' : 'peek');
      requestAnimationFrame(() => { if (current === 'peek') applySnap('peek'); });
      if (!open) body.querySelector('.sh-title')?.focus({ preventScroll: true });
    },
    /** Error in place: what happened, what to do next. A rate limit counts down, then offers the retry. */
    error(err, onRetry) {
      const code = err?.code || 'network';
      let secs = Math.max(1, Math.round(+err?.retryAfter || 40));
      const text = err?.uiText || (UI_ERR_TEXT[code] || (() => err?.message || 'Something went wrong. Try again.'))(secs);
      const retry = !['no_key', 'not_granted', 'bad_key'].includes(code);
      const demo = ['network', 'cors', 'no_key', 'not_granted'].includes(code);
      const got = cur == null ? body.querySelector('[data-f=name].fill')?.textContent : null;
      cur = null;
      kind('error', `<div class="sheet-peek" role="alert"><header class="sh-head"><h2 class="sh-title">${esc(got || 'This scan did not finish')}</h2></header>
        <p class="err-t">${uiIcon(code === 'rate_limited' ? 'clock' : code === 'network' || code === 'cors' ? 'wifi-off' : 'triangle-alert', 'b')}<span data-msg>${esc(text)}</span></p>
        <div class="acts">${retry ? `<button type="button" class="btn pri" data-e="retry"${code === 'rate_limited' ? ' disabled' : ''}>Try again</button>` : ''}
        ${demo ? '<button type="button" class="btn" data-e="demo">Use a sample</button>' : ''}${['bad_key', 'no_key'].includes(code) || err?.uiText ? '<a class="btn" href="#settings">Settings</a>' : ''}</div></div>`);
      const r = body.querySelector('[data-e=retry]');
      r?.addEventListener('click', () => { clearTimer(); onRetry?.(); });
      body.querySelector('[data-e=demo]')?.addEventListener('click', () => fire('usedemo'));
      if (code === 'rate_limited') timer = setInterval(() => {
        const msg = body.querySelector('[data-msg]');
        if (!msg) return clearTimer();
        if (--secs > 0) { msg.textContent = UI_ERR_TEXT.rate_limited(secs); return; }
        clearTimer();
        msg.textContent = 'Ready. Try the scan again.';
        r.disabled = false; r.focus({ preventScroll: true });
      }, 1000);
      applySnap('peek');
    },
    /** Hands the body to another view (the group list) and returns it. */
    host(k) { cur = null; kind(k, ''); applySnap('peek'); return body; },
    idle(html) {
      cur = null;
      kind('idle', html);
      rootEl.classList.add('is-idle');
      current = 'hidden';
      rootEl.dataset.snap = 'hidden';
      rootEl.style.setProperty('--sheet-y', '100%');
    },
    snap(s) { applySnap(s); },
    set room(px) { room = px; if (current === 'peek') applySnap('peek'); },
    hide() { clearTimer(); applySnap('hidden'); },
    get state() { return current; },
    get kind() { return rootEl.dataset.kind; },
    get top() { return current === 'hidden' ? innerHeight : innerHeight - (peekPx || measure()); },
    get scroll() { return body.scrollTop; },
    set scroll(y) { body.scrollTop = y; },
    onSnap(cb) { snapSubs.add(cb); return () => snapSubs.delete(cb); },
    focusCheck(i, fromList = false) {
      const b = body.querySelector(`[data-check="${i}"]`);
      if (!b) return;
      body.querySelectorAll('[data-check].on').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      if (!fromList) {
        const d = b.closest('details');
        if (d) d.open = true;
        applySnap('full');
        b.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
      }
    },
  };
  return api;
}

/** Currency symbol for the inline price field. */
export function sheetCurSymbol(cur) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur || 'USD', currencyDisplay: 'narrowSymbol' })
      .formatToParts(0).find((p) => p.type === 'currency')?.value || cur;
  } catch { return cur || '$'; }
}
