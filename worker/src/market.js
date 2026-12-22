// worker/src/market.js (v2.4). Real, checkable market prices for pieces with no free catalogue (vintage watches).
// Two providers, both return ONLY URLs that came from a real search, never from the model's memory:
//   1. Gemini + Google Search grounding (URLs from groundingMetadata.groundingChunks). Not on the free tier for
//      Gemini 3.x (checked 2026-12-22: the owner's key gets 429 RESOURCE_EXHAUSTED on every grounded call; the
//      pricing page lists free grounding only for gemini-2.5-flash-lite, which is closed to new users). Used
//      automatically once the key has grounding quota; a 429 switches it off for 6 h (KV flag).
//   2. A web search API with a free plan (Tavily, 1,000 searches/month, key in the TAVILY_API_KEY secret): real result
//      URLs + page excerpts, then Gemini WITHOUT tools only reads prices out of that text. Each price is checked against
//      the text of the result it is pinned to; a price that is not in the text is dropped. Search-engine result pages
//      are never scraped.
// If nothing usable comes back: an honest "no live prices found" with ready-made Chrono24 / eBay sold searches.
// Pure helpers are exported for tools/check.mjs.

export const MARKET_TTL = 86400; // 24 h for results with prices
export const MARKET_TTL_NONE = 6 * 3600; // 6 h for "nothing found"
export const MARKET_ASK_DISCOUNT = 0.85; // same rule as PRECISE_ASK_DISCOUNT in src/engine/precise.js
/** Fallback rates (1 unit -> EUR), used only if the ECB feed (frankfurter.app) does not answer. Dated. */
export const MARKET_FX_FALLBACK = { source: 'fixed ECB', date: '2026-12-22', rates: { EUR: 1, USD: 0.9355, GBP: 1.196, CHF: 1.081, CAD: 0.652, AUD: 0.608, JPY: 0.00579, SEK: 0.0888, DKK: 0.1338, PLN: 0.2255, CZK: 0.0409, HUF: 0.00273, NOK: 0.0943 } };

const SITE_NAMES = [
  [/(^|\.)chrono24\./, 'Chrono24'], [/(^|\.)ebay\./, 'eBay'], [/(^|\.)catawiki\./, 'Catawiki'], [/(^|\.)watchcharts\./, 'WatchCharts'],
  [/(^|\.)etsy\./, 'Etsy'], [/(^|\.)kleinanzeigen\./, 'Kleinanzeigen'], [/(^|\.)dorotheum\./, 'Dorotheum'], [/(^|\.)phillips\./, 'Phillips'],
  [/(^|\.)christies\./, "Christie's"], [/(^|\.)sothebys\./, "Sotheby's"], [/(^|\.)bonhams\./, 'Bonhams'], [/(^|\.)antiquorum\./, 'Antiquorum'],
  [/(^|\.)liveauctioneers\./, 'LiveAuctioneers'], [/(^|\.)invaluable\./, 'Invaluable'], [/(^|\.)lot-tissimo\./, 'Lot-tissimo'],
  [/(^|\.)watchfinder\./, 'Watchfinder'], [/(^|\.)ricardo\./, 'Ricardo'], [/(^|\.)vinted\./, 'Vinted'], [/(^|\.)numista\./, 'Numista'],
  [/(^|\.)chronocheck\./, 'ChronoCheck'], [/(^|\.)uhrforum\./, 'Uhrforum'], [/(^|\.)reddit\./, 'Reddit'],
];
const CURRENCY_SIGNS = { '€': 'EUR', '$': 'USD', 'US$': 'USD', '£': 'GBP', 'CHF': 'CHF', 'Fr.': 'CHF', 'C$': 'CAD', 'A$': 'AUD', '¥': 'JPY', 'kr': 'SEK', 'zł': 'PLN', 'Kč': 'CZK' };

export function siteName(url) {
  let h = '';
  try { h = new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
  for (const [re, n] of SITE_NAMES) if (re.test(h)) return n;
  return h;
}

/** Normalised piece description -> search string ("Ruhla Eurochron 24-31"). */
export function marketQuery(p = {}) {
  // no model and no reference read: the short name ("Ruhla Eurochron quartz watch") carries the model
  const fromName = !p.model && !p.ref ? String(p.name || '').replace(/\b(wrist)?watch(es)?\b|\bvintage\b/gi, ' ') : '';
  const parts = [p.brand, p.model, p.ref, fromName].map((x) => String(x || '').trim()).filter(Boolean);
  const q0 = parts.join(' ');
  let q = q0;
  // drop a brand repeated inside the model ("Ruhla Ruhla Eurochron")
  const seen = new Set();
  q = q.split(/\s+/).filter((w) => { const k = w.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).join(' ');
  return q.replace(/[^\p{L}\p{N}\s.\-\/&']/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
}

/** Ready-made searches a person can open and check (never a "result", always labelled as a search). */
export function marketSearchLinks(q, kind = 'watch') {
  const e = encodeURIComponent(q);
  const links = [];
  if (kind === 'watch') links.push({ title: `Chrono24 search: ${q}`, site: 'Chrono24', url: `https://www.chrono24.com/search/index.htm?query=${e}&dosearch=true`, kind: 'search' });
  links.push({ title: `eBay sold listings: ${q}`, site: 'eBay', url: `https://www.ebay.com/sch/i.html?_nkw=${e}&LH_Sold=1&LH_Complete=1`, kind: 'search' });
  if (kind === 'watch') links.push({ title: `Catawiki results: ${q}`, site: 'Catawiki', url: `https://www.catawiki.com/en/s?q=${e}`, kind: 'search' });
  return links;
}

/** True if the number appears in the text (1,234.56 / 1.234,56 / 1 234 / 154). Guards against invented prices. */
export function priceInText(price, text) {
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0) return false;
  const digits = String(text || '').replace(/(\d)[.,'   ](?=\d{3}\b)/g, '$1'); // drop thousands separators
  const whole = Math.trunc(n);
  const cands = new Set([String(whole), n.toFixed(2), n.toFixed(2).replace('.', ',')]);
  return [...cands].some((c) => new RegExp(`(^|[^\\d])${c.replace('.', '\\.')}([^\\d]|$)`).test(digits));
}

export const MARKET_EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          i: { type: 'integer' },
          price: { type: 'number' },
          currency: { type: 'string' },
          kind: { type: 'string', enum: ['sold', 'asking', 'guide', 'unknown'] },
          date: { type: 'string' },
          match: { type: 'string', enum: ['same', 'similar', 'different', 'part'] },
          note: { type: 'string' },
        },
        required: ['i', 'price', 'currency', 'kind', 'match'],
      },
    },
  },
  required: ['items'],
};

/** Prompt for the no-tools extraction step. Numbered results; the model may only point at them by number. */
export function marketExtractPrompt(p, results) {
  const piece = [p.brand && `brand ${p.brand}`, p.model && `model ${p.model}`, p.ref && `reference ${p.ref}`, p.caliber && `caliber ${p.caliber}`, p.era && `era ${p.era}`, p.condition && `condition ${p.condition}`].filter(Boolean).join(', ');
  const list = results.map((r, i) => `[${i}] ${r.title}\nURL: ${r.url}\nText: ${r.snippet}${r.page ? `\nPage: ${r.page}` : ''}`).join('\n\n');
  return `You read prices out of web search results for a flea-market buyer. The piece: ${piece || p.name}.
For each result that states a price for a whole ${p.kind || 'watch'} (not a strap, box, part or service), give:
i = the result number, price = the number exactly as written in that result's text, currency = ISO code (EUR, USD, GBP, CHF...),
kind = "sold" (sold, realised, hammer, final bid, verkauft), "asking" (for sale, buy now, listing price), "guide" (market value, price guide, estimate, average),
date = the date if the text shows one (YYYY-MM or YYYY), else "",
match = "same" (same brand and model/reference), "similar" (same brand, close model or same family), "different" (other brand or model), "part" (parts, case, dial only).
Rules: use ONLY numbers written in the text below, never your own knowledge. A price range ("€378 to €505") gives two items with kind "guide".
Skip results with no price. Return {"items": []} if none.

${list}`;
}

/** Extraction JSON + the numbered results -> verified sources. The URL always comes from results[i]. */
export function itemsFromExtraction(data, results) {
  const out = [];
  for (const it of (Array.isArray(data?.items) ? data.items : [])) {
    const r = results[it?.i];
    if (!r || !['same', 'similar'].includes(it.match)) continue;
    const price = Number(it.price);
    if (!priceInText(price, `${r.title} ${r.snippet} ${r.page || ''}`)) continue;
    const cur = String(it.currency || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    if (!cur) continue;
    out.push({
      title: r.title, site: siteName(r.url), url: r.url, price, currency: cur,
      kind: ['sold', 'asking', 'guide'].includes(it.kind) ? it.kind : 'asking', date: String(it.date || '').slice(0, 10), match: it.match,
    });
  }
  return out;
}

/** Prompt for the grounded provider (Gemini + google_search). One line per price, machine readable. */
export function marketGroundedPrompt(p) {
  const piece = [p.brand, p.model, p.ref && `ref. ${p.ref}`, p.caliber && `caliber ${p.caliber}`, p.era, p.condition && `condition ${p.condition}`].filter(Boolean).join(', ');
  return `Search the web for recent real prices of this ${p.kind || 'watch'}: ${piece || p.name}.
Look for sold results (eBay sold, Catawiki, auction houses), asking prices (Chrono24, dealers) and price guides (WatchCharts).
Write ONLY lines in this exact format, one per price you found on a page, at most 10 lines:
PRICE | CURRENCY | sold or asking or guide | YYYY-MM or blank | site name | short listing title
Use only prices you saw in the search results. Write "NONE" if you found no price for this model.`;
}

/** Grounded answer text + groundingMetadata -> sources. Each line is pinned to the chunks whose support segment lies in it. */
export function parseGroundedText(text, gm) {
  const chunks = gm?.groundingChunks || [];
  const supports = gm?.groundingSupports || [];
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/^\s*(?:[*\-•]+|\d+[.)])\s+/, '').trim();
    const f = line.split('|').map((x) => x.trim());
    if (f.length < 5) continue;
    const price = Number(String(f[0]).replace(/[^\d.,]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
    if (!Number.isFinite(price) || price <= 0) continue;
    const idx = new Set();
    for (const s of supports) {
      const seg = String(s?.segment?.text || '').trim();
      if (seg && (line.includes(seg) || seg.includes(line))) for (const k of s.groundingChunkIndices || []) idx.add(k);
    }
    const web = [...idx].map((k) => chunks[k]?.web).filter((w) => w?.uri);
    if (!web.length) continue; // not grounded: dropped, never shown
    const cur = String(f[1] || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'EUR';
    const kind = /sold|real|hammer/i.test(f[2]) ? 'sold' : /guide|value|estim/i.test(f[2]) ? 'guide' : 'asking';
    out.push({ title: f[5] || f[4] || web[0].title || '', site: web[0].title || f[4] || '', url: web[0].uri, price, currency: cur, kind, date: /\d{4}/.test(f[3]) ? f[3].slice(0, 10) : '', match: 'same' });
  }
  return out;
}

const q = (arr, p) => {
  if (!arr.length) return null;
  const i = (arr.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round(arr[lo] + (arr[hi] - arr[lo]) * (i - lo));
};

/** Sources (any currency) -> EUR range. sold beats asking beats guide; outliers (<0.3x or >3x median) dropped. */
export function summarizeMarket(sources, fx = MARKET_FX_FALLBACK) {
  const rates = fx?.rates || MARKET_FX_FALLBACK.rates;
  const conv = [];
  const seen = new Set();
  for (const s of sources || []) {
    const r = rates[s.currency];
    if (!r) continue;
    const key = s.url + '|' + s.price;
    if (seen.has(key)) continue;
    seen.add(key);
    conv.push({ ...s, price_eur: Math.round(s.price * r * 100) / 100 });
  }
  const pick = (k) => conv.filter((s) => s.kind === k);
  let basis = 'none', used = [];
  if (pick('sold').length >= 2) { basis = 'sold'; used = pick('sold'); }
  else if (pick('sold').length + pick('asking').length >= 1) { basis = pick('sold').length ? 'mixed' : 'asking'; used = [...pick('sold'), ...pick('asking')]; }
  else if (pick('guide').length) { basis = 'guide'; used = pick('guide'); }
  const v = used.map((s) => s.price_eur).sort((a, b) => a - b);
  const m0 = q(v, 0.5);
  const kept = m0 == null ? [] : v.filter((x) => x >= 0.3 * m0 && x <= 3 * m0);
  const converted = [...new Set(used.filter((s) => s.currency !== 'EUR').map((s) => s.currency))];
  // the list: used ones first (sold, then asking), then the rest, max 12
  const order = { sold: 0, asking: 1, guide: 2 };
  const list = [...conv].sort((a, b) => (used.includes(b) - used.includes(a)) || (order[a.kind] - order[b.kind]) || (a.price_eur - b.price_eur)).slice(0, 12);
  return {
    n: kept.length, basis,
    low: q(kept, 0.25), mid: q(kept, 0.5), high: q(kept, 0.75),
    currency: 'EUR',
    fx_note: converted.length ? `Converted ${converted.join(', ')} to EUR at ${fx?.source || 'fixed'} rates of ${fx?.date || 'today'}.` : null,
    sources: list,
  };
}

export function marketBasisLabel(basis, n) {
  return ({
    sold: `${n} sold results`,
    mixed: `${n} sold and asking prices`,
    asking: `${n} asking price${n === 1 ? '' : 's'} (not sold)`,
    guide: `price guide${n > 1 ? 's' : ''} (not sales)`,
  })[basis] || 'no live prices found';
}
