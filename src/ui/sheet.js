// ui/sheet.js (Builder A). Result sheet: peek 30 % / half 60 % / full 92 % on phones, a 400px panel on desktop.
// Verdict first, detail one drag away (DESIGN_SPEC §4.3, §4.4). Emits bubbling 'loupe:*' events for main.js.
import { esc, fmt, clamp } from '../lib/util.js';
import { FEES } from '../lib/deal.js';
import { watchReference, wrYears } from '../lib/watchref.js';
import { uiIcon, uiMoney, stampHtml, verdictLine, rangeText, CHECK_META, VERDICT_META } from './hud.js';

const SHEET_SNAPS = { peek: 0.30, half: 0.60, full: 0.92 };

function sheetList(a) {
  return Array.isArray(a) && a.length ? `<ul class="bul">${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">Nothing noted.</p>';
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

/** Where the price comes from, shown right under the verdict (audit P1-7). Never hidden below the fold. */
export function basisLineHtml(a) {
  if (!a) return '';
  const pb = a.price_basis;
  let tone = 'warn', icon = 'triangle-alert', text = '';
  if (a.illustrative) text = 'Sample figures, illustrative';
  else if (pb === 'face_value') { tone = 'ok'; icon = 'circle-check'; text = 'Everyday circulation coin: worth its face value'; }
  else if (pb === 'catalogue') {
    tone = 'ok'; icon = 'circle-check';
    const g = a.grade_prices?.price_grade || a.grade_prices?.grade || a.catalogue?.grade;
    text = `Numista price guide${g ? `, grade ${String(g).toUpperCase()}` : ''}`;
  } else if (pb === 'asking_listings') { tone = 'ok'; icon = 'circle-check'; text = `From ${a.comps?.n ?? 'live'} eBay asking prices, lowered 15 %`; }
  else if (pb === 'none' && a.market?.status === 'few') { tone = 'mute'; icon = 'circle-help'; text = 'Too few matching prices for a range'; }
  else if (pb === 'none') { tone = 'mute'; icon = 'circle-help'; text = 'No price found yet'; }
  else if (pb === 'sold_listings') { tone = 'ok'; icon = 'circle-check'; text = `From ${a.sources?.length || 'live'} web source${a.sources?.length === 1 ? '' : 's'}`; }
  else if (pb === 'model_estimate') text = 'Model estimate, no live prices';
  else if (pb === 'market_sold') { tone = 'ok'; icon = 'circle-check'; text = `From ${a.market?.n ?? ''} dated sales of this watch`; }
  else if (pb === 'market_asking') { tone = 'ok'; icon = 'circle-check'; text = `From ${a.market?.n ?? ''} listings (asking), lowered 15 %`; }
  else if (pb === 'market_guide') { tone = 'ok'; icon = 'circle-check'; text = 'From a web price guide, not sales'; }
  if (!text) return '';
  return `<p class="basisline ${tone}">${uiIcon(icon, 'b')}<span>${esc(text)}</span></p>`;
}


/** v2.5 key numbers under the verdict. Never "Pay up to 0 $": no asking price -> no "Pay up to"; face value -> "Pay no
 * more than face value"; resale below fees + shipping -> say it is not worth flipping. */
export function keyNumsHtml(a, deal) {
  const c = a.currency;
  let left = '';
  if (a.price_basis === 'face_value' && a.face_value) left = `<div><small>Pay no more than face value</small><b>${esc(uiMoney(a.face_value.value, a.face_value.currency || c))}</b></div>`;
  else if (a.value_mid != null && deal?.max_pay != null && deal.max_pay <= 0) left = `<div class="kn-note"><small>Pay up to</small><b class="kn-txt">Not worth flipping</b><small>fees and shipping eat the resale</small></div>`;
  else if (a.ask != null && deal?.max_pay != null) left = `<div><small>Pay up to</small><b>${esc(uiMoney(deal.max_pay, c))}</b></div>`;
  return `<div class="keynums">${left}<div><small>Resale</small><b>${esc(rangeText(a.value_low, a.value_high, c))}</b></div></div>`;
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
    <p><b>Year: ${esc(yc.options.join(' or '))}?</b> Tap the year stamped on the coin.${esc(why + price)}</p>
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
function sheetDay(t) { return t ? String(t).slice(0, 10) : ''; }
function sheetExt(url, label, cls = '') {
  return `<a href="${esc(url)}" target="_blank" rel="noopener"${cls ? ` class="${cls}"` : ''}>${esc(label)}${uiIcon('external')}</a>`;
}

function sheetSourceRow(s, full = false) {
  const sim = s.match === 'similar' ? ' · same caliber, other reference' : '';
  const house = String(s.title || '').match(/^Sold at (.+)/)?.[1]; // auction lots: the day and the house, then the site that lists them
  const where = house ? `${s.date ? s.date + ' · ' : ''}${house} (${s.site})` : `${s.site || s.title}${s.date ? ` · ${s.date}` : ''}`;
  return `<li><a href="${esc(s.url)}" target="_blank" rel="noopener"><b class="num">${esc(uiMoney(s.price, s.currency))}</b><span class="ps-kind ${esc(s.kind)}">${esc(SHEET_KIND_WORD[s.kind] || s.kind)}</span><span class="ps-site">${esc(where)}${full ? `<small>${esc((s.title || '') + sim + (s.used === false ? ' · not in the range' : ''))}</small>` : esc(sim)}</span>${uiIcon('external')}</a></li>`;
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

/** "Source: … ↗" right under the price tag (v2.4). Every price says where it comes from, with a link and the date. */
export function priceSourceHtml(a) {
  if (!a || a.engine !== 'precise') return '';
  const cat = a.catalogue, m = a.market, pb = a.price_basis;
  const day = sheetDay(cat?.checked_at || m?.checked_at || a.comps?.checked_at);
  const when = day ? `<span class="ps-when">checked ${esc(day)}</span>` : '';
  if ((pb === 'catalogue' || pb === 'face_value') && cat?.url) {
    const what = pb === 'face_value' ? 'Face value (legal tender)' : 'Catalogue guide';
    return `<div class="psrc" data-src="numista"><p><span class="ps-k">Source</span>${sheetExt(cat.url, `Numista · ${cat.title}`)}</p>
      <p class="ps-meta">${esc(what)}${pb === 'catalogue' ? ', not a sale' : ''} · ${when}</p></div>`;
  }
  if (pb === 'asking_listings' && a.comps?.source?.url) {
    return `<div class="psrc"><p><span class="ps-k">Source</span>${sheetExt(a.comps.source.url, `eBay · ${a.comps.n} live listings`)}</p><p class="ps-meta">Asking prices, not sold · ${when}</p></div>`;
  }
  if (m && (m.status === 'ok' || m.status === 'few') && m.sources?.length) {
    const few = m.status === 'few';
    const links = few ? (m.search_links || []).slice(0, 3) : [];
    return `<div class="psrc" data-src="${few ? 'market-few' : 'market'}"><p><span class="ps-k">Source</span><span>${esc(few ? `${m.found ?? m.sources.length} matching price${(m.found ?? m.sources.length) === 1 ? '' : 's'}, no range` : m.basis_label || 'web prices')}</span></p>
      ${few && m.message ? `<p class="ps-meta">${esc(m.message)}</p>` : ''}
      <ul class="ps-list">${m.sources.slice(0, 3).map((s) => sheetSourceRow(s)).join('')}</ul>
      ${links.length ? `<p class="ps-search">Check it yourself: ${links.map((l) => sheetExt(l.url, l.site === 'eBay' ? 'eBay sold' : l.site)).join(' ')}</p>` : ''}
      <p class="ps-meta">${m.sources.length > 3 ? `<button type="button" class="ps-all" data-act="allsources">See all ${m.sources.length} sources</button> · ` : ''}${marketCountText(m) ? `${esc(marketCountText(m))} · ` : ''}${m.fx_note ? `${esc(m.fx_note)} · ` : ''}${when}</p></div>`;
  }
  if (m && m.status !== 'ok') {
    const links = (m.search_links || []).slice(0, 3);
    return `<div class="psrc none" data-src="market-none"><p><span class="ps-k">Source</span><span>No live prices found</span></p>
      ${m.reason && m.reason !== 'none' && m.message ? `<p class="ps-meta">${esc(m.message)}</p>` : ''}
      ${links.length ? `<p class="ps-search">Check it yourself: ${links.map((l) => sheetExt(l.url, l.site === 'eBay' ? 'eBay sold' : l.site)).join(' ')}</p>` : ''}
      <p class="ps-meta">${when}</p></div>`;
  }
  return '';
}

const sheetNum = (n) => Number(n).toLocaleString('en', { maximumFractionDigits: 2 });

/** v2.6 what the metal is worth: a floor, not a price. Weight and fineness from Numista, spot price with its day. */
export function meltHtml(a) {
  const x = a?.melt;
  if (!x?.value) return '';
  const over = a.value_mid != null && a.currency === x.currency && x.value > a.value_mid;
  return `<div class="face-value melt">
    <p class="fv-n">${esc(x.metal[0].toUpperCase() + x.metal.slice(1))} value: ${esc(x.value < 100 ? new Intl.NumberFormat(undefined, { style: 'currency', currency: x.currency }).format(x.value) : uiMoney(x.value, x.currency))}</p>
    <p class="fv-s">${over ? 'Higher than the catalogue price today, so treat it as the floor.' : 'What the metal alone is worth today: a floor, not a sale price.'}</p>
    <p class="fv-s">${esc(`${sheetNum(x.weight)} g × ${sheetNum(x.fineness * 1000)}/1000 = ${sheetNum(x.fine_grams)} g fine, at $${sheetNum(x.spot.usd_oz)} per ounce`)} · ${sheetExt(x.source.url, x.source.name)} ${esc(sheetDay(x.spot.at))}, ${esc(x.fx.source)}</p>
  </div>`;
}

/** v2.6 catalogue facts that help to check the piece in the hand: weight, size, metal, when it left circulation. */
export function coinFactsHtml(cat) {
  const mints = cat.mint_status === 'unread' && cat.mints?.length > 1;
  const row = (k, v) => (v ? `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>` : '');
  const rows = [
    row('Weight', cat.weight ? `${sheetNum(cat.weight)} g` : ''),
    row('Diameter', cat.size ? `${sheetNum(cat.size)} mm${cat.thickness ? `, ${sheetNum(cat.thickness)} mm thick` : ''}` : ''),
    row('Metal', cat.composition),
    mints ? row('Mint', `${cat.mints.join(', ')}: look for the small letter. Price shown for ${cat.issue?.mint_letter || 'the most common one'}`) : row('Mint', cat.issue?.mint_letter),
    row('Mintage', cat.issue?.mintage && !mints ? Number(cat.issue.mintage).toLocaleString('en') : ''),
    row('Legal tender', cat.demonetized ? `No${cat.demonetized_on ? `, ended ${cat.demonetized_on}` : ''}` : ''),
    row('Made', cat.min_year ? (cat.max_year && cat.max_year !== cat.min_year ? `${cat.min_year} to ${cat.max_year}` : String(cat.min_year)) : ''),
    row('Series', cat.series), row('Engraver', cat.engravers?.join(', ')), row('Catalogue no.', cat.references?.join(', ')),
  ].join('');
  return rows ? `<dl class="facts coin-facts">${rows}</dl>` : '';
}

/** v2.6 sourced facts about the maker, the movement and the reference. Works for every engine and for saved pieces. */
export function watchRefHtml(a) {
  if (!a || a.category !== 'watch') return '';
  const c = a.clues || {};
  const w = watchReference({ brand: c.maker || a.maker_or_issuer, model: c.watch_model, name: a.name, ref: c.reference || a.reference, caliber: c.caliber, era: c.era || a.year_or_period });
  if (!w) return '';
  const src = (s) => `<a class="wr-src" href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}${uiIcon('external')}</a>`;
  const list = (title, xs) => (xs.length ? `<h4>${title}</h4><ul class="wr-list">${xs.map((x) => `<li>${esc(x.text)} ${src(x.src)}</li>`).join('')}</ul>` : '');
  const row = (k, v) => (v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : '');
  const k = w.caliber, f = w.reference;
  const beat = k?.vph ? (k.type === 'quartz' ? `${k.vph.toLocaleString('en')} Hz` : `${k.vph.toLocaleString('en')} beats per hour`) : '';
  return `<section class="sec watchref" aria-labelledby="sh-wr"><h3 id="sh-wr">What is known about this watch</h3>
    ${w.conflicts.length ? `<ul class="wr-list wr-warn">${w.conflicts.map((x) => `<li>${uiIcon('triangle-alert', 'b')}<span>${esc(x.text)} ${src(x.src)}</span></li>`).join('')}</ul>` : ''}
    ${f ? `<h4>Reference ${esc(f.ref)}</h4><p>${esc(`${f.name}, caliber ${f.caliber}, ${f.years[1] ? `${f.years[0]} to ${f.years[1]}` : f.years[0]}. ${f.text}`)} ${src(f.src)}</p>` : ''}
    ${k ? `<h4>Movement: ${esc(k.maker)} ${esc(k.caliber)}</h4><dl class="facts">${row('Winding', k.type)}${row('Jewels', k.jewels)}${row('Speed', beat)}${row('Runs for', k.reserve_h ? `about ${k.reserve_h} hours` : '')}${row('Diameter', k.diameter_mm ? `${k.diameter_mm} mm` : '')}${row('Made', wrYears(k.years))}</dl>
      <p>${esc(k.note)} ${src(k.src)}</p>` : ''}
    ${list('Look out for', w.flags)}${list('How to date it', w.dating)}${list(w.brand ? `About ${esc(w.brand.name)} (${esc(w.brand.country)})` : 'About', w.facts)}
    <p class="ps-meta">Pages read ${esc(w.checked)}. Compare with the watch in your hand.</p></section>`;
}

/** Precise engine block: face value, Numista prices by grade, eBay listings or the "coming soon" note. Empty for other engines. */
export function preciseHtml(a) {
  if (!a || a.engine !== 'precise') return '';
  const out = [];
  const cat = a.catalogue, gp = a.grade_prices, comps = a.comps;
  const rf = readFieldsHtml(a);
  if (rf) out.push(rf);
  if (cat) {
    const issue = cat.issue, mintUnread = cat.mint_status === 'unread';
    const meta = [cat.issuer, issue?.year, issue?.mint_letter && !mintUnread ? `mint ${issue.mint_letter}` : '', issue?.mintage && !mintUnread ? `mintage ${Number(issue.mintage).toLocaleString('en')}` : '', cat.composition].filter(Boolean);
    out.push(`<div class="cat-id">
      ${cat.obverse_thumbnail ? `<img src="${esc(cat.obverse_thumbnail)}" alt="Catalogue picture, obverse" width="64" height="64" loading="lazy" referrerpolicy="no-referrer">` : ''}
      ${cat.reverse_thumbnail ? `<img src="${esc(cat.reverse_thumbnail)}" alt="Catalogue picture, reverse" width="64" height="64" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <p>${cat.exact ? `<span class="cat-exact">${uiIcon('check', 'b')}Exact match${issue?.year ? `, ${esc(issue.year)} issue` : ''}</span>` : ''}<b>${esc(cat.title)}</b>${meta.map((m) => `<small>${esc(m)}</small>`).join('')}${cat.exact && cat.why ? `<small>Told apart by: ${esc(cat.why)}</small>` : ''}</p>
    </div>`);
  }
  if (a.melt?.value) out.push(meltHtml(a));
  if (a.face_value && a.face_value.value != null) {
    const fv = uiMoney(a.face_value.value, a.face_value.currency || a.currency);
    out.push(`<div class="face-value${a.price_basis === 'face_value' ? ' rules' : ''}">
      <p class="fv-n">Face value: ${esc(fv)}</p>
      <p class="fv-s">${a.price_basis === 'face_value' ? `Everyday circulation coin, worth its face value. Don't pay more than ${esc(fv)}.` : 'The catalogue price for your grade is higher than face value, so Loupe uses the catalogue price.'}</p>
    </div>`);
  }
  if (gp?.prices?.length) {
    out.push(`<table class="grades">
      <caption>Price by grade <span>${cat?.url ? `Source: ${sheetExt(cat.url, 'Numista')}` : 'Numista price guide'}, ${esc(gp.currency)}${cat?.checked_at ? `, ${esc(sheetDay(cat.checked_at))}` : ''}</span></caption>
      <thead class="vh"><tr><th scope="col">Grade</th><th scope="col">Catalogue price</th></tr></thead>
      <tbody>${gp.prices.map((p) => {
        const on = p.grade === gp.grade;
        return `<tr${on ? ' class="on" aria-current="true"' : ''}><th scope="row"><abbr title="${esc(SHEET_GRADE_NAME[p.grade] || p.grade)}">${esc(p.grade.toUpperCase())}</abbr><span class="gname">${esc(SHEET_GRADE_NAME[p.grade] || '')}</span>${on ? '<span class="yours">Your piece</span>' : ''}</th><td>${esc(uiMoney(p.price, gp.currency))}</td></tr>`;
      }).join('')}</tbody></table>`);
  } else if (cat) out.push('<p class="muted">Numista has no prices for this issue yet.</p>');
  if (cat) out.push(coinFactsHtml(cat));
  if (comps) {
    out.push(`<div class="comps-box"><h4>Live listings <span>asking prices, not sold</span></h4>
      <p class="comps-sum num">${esc(comps.n)} listings${comps.median != null ? ` · median ${esc(uiMoney(comps.median, comps.currency))} · ${esc(uiMoney(comps.low, comps.currency))}–${esc(uiMoney(comps.high, comps.currency))}` : ''}</p>
      ${comps.items?.length ? `<ul class="comps">${comps.items.map((it) => `<li><a href="${esc(it.url)}" target="_blank" rel="noopener"><b class="num">${esc(uiMoney(it.price, it.currency))}</b><span>${esc(it.title)}${it.condition ? `<small>${esc(it.condition)}</small>` : ''}</span>${uiIcon('external')}</a></li>`).join('')}</ul>` : ''}
      <p class="src-line">Source: eBay${comps.marketplace ? ` (${esc(comps.marketplace)})` : ''}${comps.checked_at ? `, checked ${esc(String(comps.checked_at).slice(0, 10))}` : ''}.</p></div>`);
  } else if (a.comps_status === 'not_configured' && !a.market) {
    out.push(`<p class="comps-soon">${uiIcon('clock')}<span><b>eBay price comparisons: coming soon.</b> For now Loupe shows ${cat ? 'the Numista catalogue price' : 'what the photo shows, with no price'}.</span></p>`);
  }
  if (!out.length) return '';
  return `<section class="sec precise" aria-labelledby="sh-cat"><h3 id="sh-cat">${cat ? 'Catalogue value' : 'Market data'}</h3>${out.join('\n')}</section>`;
}

/** Full source list (bottom of the sheet). Market sources show price, sold/asking and date; searches are labelled as searches. */
export function sourcesListHtml(a) {
  const m = a?.market;
  if (m) {
    const rows = (m.sources || []).map((s) => sheetSourceRow(s, true)).join('');
    const extra = (a.sources || []).filter((s) => !(m.sources || []).some((x) => x.url === s.url));
    return `${rows ? `<ul class="ps-list full">${rows}</ul>` : '<p class="muted">No live prices found for this model.</p>'}
      ${extra.length ? `<ul class="src">${extra.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a></li>`).join('')}</ul>` : ''}
      ${m.search_links?.length ? `<p class="ps-search">Search it yourself: ${m.search_links.map((l) => sheetExt(l.url, l.title)).join(' ')}</p>` : ''}
      <p class="ps-meta">${esc(m.provider ? `Found by ${m.provider}` : '')}${m.checked_at ? ` · checked ${esc(sheetDay(m.checked_at))}` : ''}</p>`;
  }
  return a?.sources?.length ? `<ul class="src">${a.sources.slice(0, 8).map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a></li>`).join('')}</ul>` : `<p class="muted">No live sources for this answer. Treat the range as a model estimate.</p>`;
}

function sheetPct(x) { return x == null ? '—' : Math.round(x) + ' %'; }

/** createSheet(rootEl) -> {show(appraisal, deal, opts), showTray(tray, onPick), snap(s), hide(), onSnap(cb), focusCheck(i), setSaved(b)} */
export function createSheet(rootEl) {
  rootEl.classList.add('sheet');
  rootEl.setAttribute('aria-label', 'Details');
  rootEl.innerHTML = `<button type="button" class="sheet-handle" aria-label="Expand details" aria-expanded="false"><i></i></button><div class="sheet-body" tabindex="-1"></div>`;
  const handle = rootEl.querySelector('.sheet-handle');
  const body = rootEl.querySelector('.sheet-body');
  const mq = matchMedia('(min-width: 960px)');
  let current = 'hidden';
  const snapSubs = new Set();
  let cur = null; // {a, deal, opts}

  function heightFor(s) { return s === 'hidden' ? 0 : (SHEET_SNAPS[s] || 0.3) * innerHeight; }
  function applySnap(s) {
    current = s;
    const full = SHEET_SNAPS.full * innerHeight;
    rootEl.style.setProperty('--sheet-y', s === 'hidden' ? '100%' : `${Math.round(full - heightFor(s))}px`);
    handle.setAttribute('aria-expanded', String(s === 'full' || s === 'half'));
    handle.setAttribute('aria-label', s === 'full' ? 'Collapse details' : 'Expand details');
    rootEl.dataset.snap = s;
    snapSubs.forEach((cb) => { try { cb(s); } catch {} });
  }

  // Drag: follows the finger, snaps to the nearest stop on release.
  let drag = null;
  function onDown(e) {
    if (mq.matches || current === 'hidden') return;
    if (e.target.closest('input,textarea,select,a,button:not(.sheet-handle)')) return;
    if (e.currentTarget === body && body.scrollTop > 0) return;
    drag = { y0: e.clientY, h0: heightFor(current), moved: false, id: e.pointerId };
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = drag.y0 - e.clientY;
    if (!drag.moved && Math.abs(dy) < 6) return;
    if (!drag.moved && current === 'full' && dy > 0 && e.target.closest?.('.sheet-body')) { drag = null; return; }
    if (!drag.moved) { drag.moved = true; rootEl.classList.add('dragging'); try { e.target.setPointerCapture?.(e.pointerId); } catch {} }
    const h = clamp(drag.h0 + dy, 0.18 * innerHeight, SHEET_SNAPS.full * innerHeight);
    rootEl.style.setProperty('--sheet-y', `${Math.round(SHEET_SNAPS.full * innerHeight - h)}px`);
    drag.h = h;
  }
  function onUp() {
    if (!drag) return;
    rootEl.classList.remove('dragging');
    if (drag.moved && drag.h != null) {
      const frac = drag.h / innerHeight;
      const best = Object.entries(SHEET_SNAPS).sort((x, y) => Math.abs(x[1] - frac) - Math.abs(y[1] - frac))[0][0];
      applySnap(best);
      drag.suppressClick = true;
      setTimeout(() => { drag = null; }, 0);
      return;
    }
    drag = null;
  }
  for (const el of [handle, body]) el.addEventListener('pointerdown', onDown);
  addEventListener('pointermove', onMove, { passive: true });
  addEventListener('pointerup', onUp);
  addEventListener('pointercancel', onUp);
  handle.addEventListener('click', () => {
    if (drag?.suppressClick) return;
    applySnap(current === 'peek' ? 'half' : current === 'half' ? 'full' : 'peek');
  });
  addEventListener('resize', () => { if (current !== 'hidden') applySnap(current); });

  const fire = (name, detail) => rootEl.dispatchEvent(new CustomEvent('loupe:' + name, { bubbles: true, detail }));

  function peekHtml(a, deal) {
    const c = a.currency;
    const v = deal?.verdict;
    // v2.5: the asking-price call to action already sits on the result card (HUD); here only the field itself.
    const top = v ? stampHtml(v) : '';
    const askInline = v == null || a.ask == null
      ? `<form class="inlineask" data-form="ask"><label class="askbox"><span class="vh">Asking price</span><span class="cur" aria-hidden="true">${esc(sheetCurSymbol(c))}</span><input name="ask" inputmode="decimal" autocomplete="off" placeholder="Asking price" value="${a.ask ?? ''}"></label><button class="btn pri" type="submit">Get verdict</button></form>`
      : '';
    return `<div class="sheet-peek">
      ${top}
      ${basisLineHtml(a)}
      ${v && v !== 'BUY' ? `<p class="verline">${esc(verdictLine(deal, a))}</p>` : ''}
      ${yearCheckHtml(a)}
      ${askInline}
      ${keyNumsHtml(a, deal)}
      ${fxNoteHtml(a)}
      ${priceSourceHtml(a)}
      <p class="disc">Estimate, not an appraisal. Check sold listings before big buys.</p>
    </div>`;
  }

  function detailHtml(a, deal, opts) {
    const c = a.currency;
    const checks = a.checks || [];
    const plat = FEES.platforms[deal?.platform]?.label || 'eBay';
    const roiPct = deal?.roi == null ? null : Math.round(deal.roi * 100);
    const meta = [a.category, a.origin || a.maker_or_issuer, a.year_or_period].filter(Boolean).join(' · ');
    const notice = a.notice === 'no_credits' ? `<p class="hintq" role="note">Live prices need credits. Showing a model estimate.</p>` : '';
    const askEdit = a.ask != null ? `<form class="inlineask" data-form="ask" style="margin:0 0 12px"><label class="askbox"><span class="muted" style="white-space:nowrap">Asking price</span><span class="cur" aria-hidden="true">${esc(sheetCurSymbol(c))}</span><input name="ask" inputmode="decimal" autocomplete="off" value="${a.ask}" aria-label="Asking price"></label><button class="btn" type="submit">Update</button></form>` : '';
    return `
    <section class="sec" aria-label="Deal">
      ${askEdit}
      ${deal?.max_pay > 0 && a.ask != null && a.price_basis !== 'face_value' ? `<div class="dealline"><span>Open at ${esc(uiMoney(deal.open_with, c))}</span>${deal.profit != null ? `<span>Profit ≈ ${esc(uiMoney(deal.profit, c))}</span>` : ''}${roiPct != null && roiPct <= 300 ? `<span>ROI ${roiPct} %</span>` : ''}</div>` : ''}
      ${deal?.hint ? `<p class="hintq">${esc(deal.hint)}</p>` : ''}
      ${rangeBarHtml(a, deal)}
      ${deal?.max_pay > 0 && a.price_basis !== 'face_value' ? `<details class="how"><summary>How we got ${esc(uiMoney(deal.max_pay, c))}${uiIcon('chevron-down')}</summary>
        <dl>
          <dt>Price source</dt><dd>${esc(priceSourceLabel(a))}</dd>
          <dt>Price basis (between low and mid, by confidence)</dt><dd>${esc(uiMoney(deal.basis, c))}</dd>
          <dt>${esc(plat)} fees</dt><dd>${deal.fee_pct != null ? deal.fee_pct.toFixed(1).replace(/\.0$/, '') + ' %' : '—'}</dd>
          <dt>Shipping</dt><dd>${esc(uiMoney(deal.shipping, c))}</dd>
          <dt>You'd net</dt><dd>${esc(uiMoney(deal.net, c))}</dd>
          <dt>Target return</dt><dd>${Math.round((deal.target_roi ?? 0.5) * 100)} %</dd>
          <dt>Pay up to = net ÷ (1 + return)</dt><dd>${esc(uiMoney(deal.max_pay, c))}</dd>
        </dl>
        <p>Fees checked ${esc(FEES.checked)}. Change them in Settings.</p></details>` : ''}
      ${a.summary ? `<p class="summary">${esc(a.summary)}</p>` : ''}
      ${notice}
    </section>
    ${preciseHtml(a)}
    ${watchRefHtml(a)}
    ${checks.length ? `<section class="sec" aria-labelledby="sh-orig"><h3 id="sh-orig">Originality${a.original_pct != null ? ` · ${a.original_pct} %` : ''}</h3>
      <ol class="checks">${checks.map((k, i) => {
        const m = CHECK_META[k.status] || CHECK_META.unknown;
        return `<li><button type="button" data-check="${i}" class="cst-${k.status}" aria-label="Check ${i + 1}: ${esc(k.label)}, ${esc(m.word)}">
          <span class="cnum">${i + 1}</span><span class="ct"><b>${esc(k.label)}</b>${k.note ? `<small>${esc(k.note)}</small>` : ''}</span>${uiIcon(m.icon)}</button></li>`;
      }).join('')}</ol></section>` : ''}
    <section class="sec" aria-labelledby="sh-cond"><h3 id="sh-cond">Condition</h3>
      <p><b>${esc(a.condition_grade || '—')}</b>${a.condition_pct != null ? ` <span class="muted num">· ${a.condition_pct} %</span>` : ''}</p>
      ${a.condition_notes?.length ? sheetList(a.condition_notes) : ''}</section>
    <section class="sec" aria-labelledby="sh-id"><h3 id="sh-id">Identification</h3>
      <p class="sec-title">${esc(a.name || 'Unidentified piece')}</p>
      ${meta ? `<p class="muted">${esc(meta)}</p>` : ''}
      <dl class="facts" style="margin-top:12px">
        ${a.maker_or_issuer ? `<dt>Maker</dt><dd>${esc(a.maker_or_issuer)}</dd>` : ''}
        ${a.reference ? `<dt>Reference</dt><dd>${esc(a.reference)}</dd>` : ''}
        ${a.year_or_period ? `<dt>Year</dt><dd>${esc(a.year_or_period)}</dd>` : ''}
        <dt>Confidence</dt><dd>${esc(a.confidence ? a.confidence[0].toUpperCase() + a.confidence.slice(1) : '—')}${a.confidence_pct != null ? ` (${a.confidence_pct} %)` : ''}</dd>
        ${a.engine ? `<dt>Engine</dt><dd>${esc(({ demo: 'Demo, sample results', precise: 'Precise (Numista catalogue)', claude: 'Claude', gemini: 'Gemini', openrouter: 'OpenRouter' })[a.engine] || a.engine)}</dd>` : ''}
      </dl></section>
    <section class="sec" aria-labelledby="sh-pr"><h3 id="sh-pr">Prices</h3>
      <div class="prices">
        <div><small>Dealer pays you</small><b>${esc(uiMoney(a.dealer_buy_price, c))}</b></div>
        <div><small>Private sale</small><b>${esc(uiMoney(a.private_sale_price, c))}</b></div>
        <div><small>Shop asking</small><b>${esc(uiMoney(a.retail_ask_price, c))}</b></div>
      </div></section>
    <div class="cols">
      <section class="sec" aria-labelledby="sh-vd"><h3 id="sh-vd">What moves the price</h3>${sheetList(a.value_drivers)}</section>
      <section class="sec" aria-labelledby="sh-ac"><h3 id="sh-ac">Check before buying</h3>${sheetList(a.authenticity_checks)}</section>
      <section class="sec" aria-labelledby="sh-ws"><h3 id="sh-ws">Where to sell</h3>${sheetList(a.where_to_sell)}</section>
      <section class="sec" aria-labelledby="sh-pa"><h3 id="sh-pa">Photos that would help</h3>${sheetList(a.photos_to_add)}</section>
    </div>
    <section class="sec" aria-labelledby="sh-src" id="sh-srcsec"><h3 id="sh-src">Price sources</h3>
      ${sourcesListHtml(a)}</section>
    <section class="sec">
      <div class="field"><label for="sh-notes">What you know (optional)</label>
      <textarea id="sh-notes" rows="2" placeholder="e.g. box and papers, serviced 2019, serial on back">${esc(opts.notes || '')}</textarea></div>
    </section>
    <section class="sec" aria-label="Actions">
      <div class="acts">
        ${opts.saved ? `<button type="button" class="btn" data-act="remove">${uiIcon('trash')}Remove from collection</button>` : `<button type="button" class="btn pri" data-act="save">${uiIcon('bookmark', 'b')}Save</button>`}
        <button type="button" class="btn" data-act="again">${uiIcon('camera')}Scan another</button>
        ${opts.fromTray ? `<button type="button" class="btn" data-act="backtray">${uiIcon('chevron-left')}Back to tray</button>` : ''}
      </div>
      <div class="acts">
        <button type="button" class="btn ghost" data-act="report">${uiIcon('flag')}Report wrong ID</button>
        <button type="button" class="btn ghost" data-act="share">${uiIcon('share')}Share verdict</button>
      </div>
      <p class="disc" style="margin-top:12px">Estimate, not an appraisal. Check sold listings before big buys. Authenticate anything valuable with a specialist (watchmaker, PCGS/NGC, PMG).</p>
    </section>`;
  }

  function wire() {
    body.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.act === 'allsources') {
        applySnap(mq.matches ? current : 'full');
        body.querySelector('#sh-srcsec')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        return;
      }
      fire(b.dataset.act, { appraisal: cur?.a, deal: cur?.deal, button: b });
    }));
    body.querySelectorAll('[data-check]').forEach((b) => b.addEventListener('click', () => {
      const i = +b.dataset.check;
      api.focusCheck(i, true);
      fire('check', { i });
    }));
    body.querySelectorAll('[data-year]').forEach((b) => b.addEventListener('click', () => fire('year', { year: b.dataset.year })));
    body.querySelectorAll('[data-year-other]').forEach((b) => b.addEventListener('click', () => {
      const f = b.closest('.yearchk')?.querySelector('[data-year-form]');
      if (f) { f.hidden = false; f.querySelector('input').focus(); }
    }));
    body.querySelectorAll('[data-year-form]').forEach((f) => f.addEventListener('submit', (e) => {
      e.preventDefault();
      const y = String(f.querySelector('input').value || '').match(/^\s*(1[5-9]\d\d|20\d\d)\s*$/)?.[1];
      if (y) fire('year', { year: y }); else f.querySelector('input').setAttribute('aria-invalid', 'true');
    }));
    body.querySelectorAll('[data-form=ask]').forEach((f) => f.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = parseFloat(String(f.ask.value).replace(/[^\d.]/g, ''));
      if (!Number.isFinite(v)) { f.ask.focus(); return; }
      fire('ask', { ask: v });
    }));
    const n = body.querySelector('#sh-notes');
    if (n) n.addEventListener('change', () => fire('notes', { notes: n.value }));
  }

  const api = {
    show(a, deal, opts = {}) {
      cur = { a, deal, opts };
      rootEl.classList.remove('is-idle');
      rootEl.dataset.kind = 'result';
      body.innerHTML = peekHtml(a, deal) + detailHtml(a, deal, opts);
      wire();
      if (current === 'hidden' || rootEl.dataset.was === 'tray') applySnap('peek');
      rootEl.dataset.was = 'result';
      body.scrollTop = 0;
    },
    showTray(tray, onPick) {
      cur = null;
      rootEl.classList.remove('is-idle');
      rootEl.dataset.kind = 'tray';
      const c = tray.currency;
      const items = tray.items.slice().sort((x, y) => (y.best - x.best) || ((y.score ?? 0) - (x.score ?? 0)));
      body.innerHTML = items.length ? `<div class="sheet-peek">
        <p class="sec-title" style="font-size:24px">${esc(tray.items.length)} pieces, best first</p>
        <p class="muted" style="margin-bottom:12px">Tap a piece to check it up close.</p>
        <ul class="trayrows">${items.map((it) => `<li><button type="button" data-id="${esc(it.id)}" class="${it.best ? 'best' : ''}">
          <span class="tnum" aria-hidden="true">${esc(it.label)}</span>
          <span class="tt"><b>${esc(it.guess || 'Unknown piece')}</b><small>est ${esc(rangeText(it.est_low, it.est_high, c))}${it.note ? ' · ' + esc(it.note.replace(/^Check this one:\s*/i, '')) : ''}</small>
          ${it.best ? `<span class="flag">${uiIcon('flag')}Check this one</span>` : ''}</span>${uiIcon('chevron-right')}</button></li>`).join('')}</ul>
        <p class="disc" style="margin-top:12px">Quick guesses from one photo. Scan a piece up close for a verdict.</p></div>`
        : `<div class="sheet-peek"><div class="noask">${uiIcon('scan')}<span>No pieces found. Move closer and try again.</span></div></div>`;
      body.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => onPick?.(tray.items.find((x) => x.id === b.dataset.id))));
      rootEl.dataset.was = 'tray';
      applySnap('peek');
    },
    /** Desktop placeholder when nothing is scanned yet. */
    idle(html) {
      cur = null;
      rootEl.classList.add('is-idle');
      rootEl.dataset.kind = 'idle';
      body.innerHTML = html;
      current = 'hidden';
      rootEl.style.setProperty('--sheet-y', '100%');
    },
    snap(s) { applySnap(mq.matches ? 'full' : s); },
    hide() { applySnap('hidden'); },
    get state() { return current; },
    get current() { return cur; },
    onSnap(cb) { snapSubs.add(cb); return () => snapSubs.delete(cb); },
    focusCheck(i, fromList = false) {
      const b = body.querySelector(`[data-check="${i}"]`);
      if (!b) return;
      body.querySelectorAll('[data-check].on').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      if (!fromList) {
        if (current !== 'full') applySnap('full');
        b.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    },
    setSaved(saved) {
      if (!cur) return;
      cur.opts.saved = saved;
      const a = body.querySelector('[data-act=save],[data-act=remove]');
      if (!a) return;
      if (saved) { a.outerHTML = `<button type="button" class="btn" data-act="saved" disabled>${uiIcon('check', 'b')}Saved</button>`; }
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
