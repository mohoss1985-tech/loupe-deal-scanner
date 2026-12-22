// worker/src/market.js (v2.4, rewritten in v2.6). Checkable market prices for pieces with no free catalogue (vintage watches).
// Two providers, both give ONLY URLs that came from a real search, never from a model's memory:
//   1. Gemini + Google Search grounding, when the key has quota for it (a 429 switches it off for 6 h).
//   2. Tavily web search (free plan: 1,000 searches a month). v2.6 reads the prices with the fixed rules below, no model.
// v2.6 rules, after live scans mixed other watches, shipping costs and discounts into a range:
//   - the text that belongs to a price must itself name this watch (reference, else caliber, else a specific model name);
//   - one price per listing or lot; shipping, discounts, estimates, open bids, parts, straps and clocks are rejected;
//   - a range needs 3 independent sold lots or 5 independent listings, never mixed; below that the listings are shown alone;
//   - a date is shown only if it is the sale or listing date, never the year of the watch.
// Search-engine and marketplace pages are never fetched: only the text the search API returns is read.
// Pure helpers are exported for tools/check.mjs.

export const MARKET_TTL = 86400; // 24 h for results with prices
export const MARKET_TTL_NONE = 6 * 3600; // 6 h for "nothing found"
export const MARKET_MIN_SOLD = 3; // independent sold lots needed for a range
export const MARKET_MIN_ASKING = 5; // independent listings needed for a range
/** Fallback rates (1 unit -> EUR), used only if the ECB feed (frankfurter.app) does not answer. Dated. */
export const MARKET_FX_FALLBACK = { source: 'fixed ECB', date: '2026-12-22', rates: { EUR: 1, USD: 0.9355, GBP: 1.196, CHF: 1.081, CAD: 0.652, AUD: 0.608, JPY: 0.00579, SEK: 0.0888, DKK: 0.1338, PLN: 0.2255, CZK: 0.0409, HUF: 0.00273, NOK: 0.0943 } };

const SITE_NAMES = [
  [/(^|\.)chrono24\./, 'Chrono24'], [/(^|\.)ebay\./, 'eBay'], [/(^|\.)catawiki\./, 'Catawiki'], [/(^|\.)watchcharts\./, 'WatchCharts'],
  [/(^|\.)etsy\./, 'Etsy'], [/(^|\.)kleinanzeigen\./, 'Kleinanzeigen'], [/(^|\.)dorotheum\./, 'Dorotheum'], [/(^|\.)phillips\./, 'Phillips'],
  [/(^|\.)christies\./, "Christie's"], [/(^|\.)sothebys\./, "Sotheby's"], [/(^|\.)bonhams\./, 'Bonhams'], [/(^|\.)antiquorum\./, 'Antiquorum'],
  [/(^|\.)liveauctioneers\./, 'LiveAuctioneers'], [/(^|\.)invaluable\./, 'Invaluable'], [/(^|\.)lot-tissimo\./, 'Lot-tissimo'],
  [/(^|\.)watchfinder\./, 'Watchfinder'], [/(^|\.)ricardo\./, 'Ricardo'], [/(^|\.)vinted\./, 'Vinted'], [/(^|\.)numista\./, 'Numista'],
  [/(^|\.)everywatch\./, 'EveryWatch'], [/(^|\.)picclick\./, 'PicClick'], [/(^|\.)chronocheck\./, 'ChronoCheck'], [/(^|\.)uhrforum\./, 'Uhrforum'], [/(^|\.)reddit\./, 'Reddit'],
];

export function siteName(url) {
  let h = '';
  try { h = new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
  for (const [re, n] of SITE_NAMES) if (re.test(h)) return n;
  return h;
}

// country words the photo reader puts in a name ("Ruhla Eurochron watch, Germany"): never part of a model
const MK_COUNTRY = /\b(germany|german|gdr|ddr|east|west|switzerland|swiss|france|french|japan|japanese|ussr|soviet|russian?|usa|united states|american|italy|italian|england|english|britain|british|china|chinese|belarus)\b/gi;

/** Normalised piece description -> search string ("Ruhla Eurochron 24-31"). */
export function marketQuery(p = {}) {
  // no model and no reference read: the short name ("Ruhla Eurochron quartz watch") carries the model
  const fromName = !p.model && !p.ref ? String(p.name || '').replace(/\b(wrist)?watch(es)?\b|\bvintage\b/gi, ' ').replace(MK_COUNTRY, ' ') : '';
  const parts = [p.brand, p.model, p.ref, fromName].map((x) => String(x || '').trim()).filter(Boolean);
  const q0 = parts.join(' ');
  let q = q0;
  // drop a brand repeated inside the model ("Ruhla Ruhla Eurochron")
  const seen = new Set();
  q = q.split(/\s+/).filter((w) => { const k = w.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).join(' ');
  return q.replace(/[^\p{L}\p{N}\s.\-\/&']/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
}

/** What the web search asks for: the watch plus the facts that tell it apart (reference, caliber, era). */
export function marketSearchQuery(p = {}) {
  const base = marketQuery(p);
  const has = (x) => base.toLowerCase().includes(String(x).toLowerCase());
  const cal = mkCaliber(p.caliber), era = String(p.era || '').replace(/[^\p{L}\p{N}\s\-]/gu, ' ').trim();
  return [base, cal && !has(cal) ? `cal. ${cal}` : '', era && !has(era) ? era : ''].filter(Boolean).join(' ').slice(0, 130);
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

// ---------------------------------------------------------------- what the watch is
const MK_GENERIC = new Set('watch watches wristwatch vintage automatic automatik quartz quarz manual handwound hand wound winding mechanical chronograph chrono date day daydate steel stainless gold plated silver mens men ladies lady women gents gent unisex classic sport sports original dress swiss japan made the and with old retro rare analog digital uhr armbanduhr herrenuhr damenuhr montre round square dial black white blue unknown model wrist jewels time only calendar tone two bicolor case strap leather bracelet numerals roman arabic military pilot dress sunburst textured cushion tank collection series model'.split(' '));
const mkEsc = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mkWords = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** "Seiko cal. 7009A automatic" -> "7009A"; '' when no caliber number was read. */
export function mkCaliber(x) {
  return String(x || '').replace(/\b(cal(iber|ibre)?|kaliber|movement|automatic|quartz|manual|jewels?)\b\.?/gi, ' ').match(/\b(?=[A-Z\d.\-]*\d{2})[A-Z\d][A-Z\d.\-]*/i)?.[0]?.replace(/[.\-]+$/, '') || '';
}
/** "1960s" -> [1960, 1969]; "c. 1965" -> [1965, 1965]; "1960s-1970s" -> [1960, 1979]; null if no year. */
export function eraRange(x) {
  const ys = [...String(x || '').matchAll(/\b(1[89]\d\d|20\d\d)(s?)/g)].map((m) => [+m[1], m[2] ? +m[1] + 9 : +m[1]]);
  return ys.length ? [Math.min(...ys.map((y) => y[0])), Math.max(...ys.map((y) => y[1]))] : null;
}
/** The facts a listing is checked against. `basis` '' = too vague to price (a brand alone is not a watch). */
export function marketIdentity(p = {}) {
  const brand = mkWords(p.brand);
  const ref = /\d{2}/.test(p.ref || '') ? String(p.ref).replace(/^\s*(ref(erence)?|st|no)\b\.?\s*/i, '').trim() : '';
  const caliber = mkCaliber(p.caliber);
  const src = (p.model || p.name || '').replace(MK_COUNTRY, ' ');
  const model = [...new Set(mkWords(src))].filter((w) => w.length > 2 && !/^\d+s?$/.test(w) && !MK_GENERIC.has(w) && !brand.includes(w) && w !== caliber.toLowerCase())
    .slice(0, p.model ? 4 : 2); // a free-text name: the model comes first, the description after it
  const all = `${p.model || ''} ${p.name || ''} ${p.caliber || ''}`;
  const movement = /quar(t)?z|lcd|digital/i.test(all) ? 'quartz' : /automati|self.?wind/i.test(all) ? 'automatic' : /manual|hand.?w(ou|i)nd|handaufzug/i.test(all) ? 'manual' : '';
  return { brand, ref, caliber, model, movement, era: eraRange(p.era), basis: ref ? 'reference' : caliber && brand.length ? 'caliber' : model.length && brand.length ? 'model' : '' };
}
const mkRefRe = (ref) => new RegExp(`(?<![\\p{L}\\d])(?:[a-z]{1,2}[ .]?)?${ref.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(mkEsc).join('[ .\\-/]{0,2}0?')}(?!\\d)`, 'iu');
const mkCalRe = (cal) => new RegExp(`(?<!\\d|\\d[.,])${mkEsc(cal.replace(/(\d)[a-z]$/i, '$1'))}(?![\\d]|[.,]\\d)`, 'i');

const MK_PART = /\b(dial only|cadran seul|parts?|ersatzteile?|spares?|movement only|uhrwerk|werk f[üu]r|for parts|bastler|defekte?r?|defective|not working|non.?working|l[äa]uft nicht|broken|case only|geh[äa]use f[üu]r|crown|krone|crystal|uhrglas|bezel|l[üu]nette|hands set|zeiger f[üu]r|maske|strap only|straps?\s+for|band f[üu]r|bracelet for|bracelet only|replacement|service kit|gasket|manual book|booklet|anleitung|brochure|katalog|box only|empty box|werbung|advert(isement)?|poster)\b/i;
const MK_CLOCK = /\b(wecker|wanduhr|tischuhr|alarm clock|wall clock|desk clock|table clock|stoppuhr|stopwatch|taschenuhr|pocket watch|kuckucksuhr|reisewecker|autouhr|küchenuhr)\b/i;
const MK_COPY = /\b(replica|homage|fake|imitation|look.?alike|in the style of)\b/i;

/** Does this text name the watch? -> {match:'same'|'similar'|null, reason}. "similar" is shown but never counted. */
export function matchListing(text, id) {
  const t = String(text || ''), words = mkWords(t);
  if (MK_PART.test(t) || (/\b(zifferblatt|ziffernblatt)\b/i.test(t) && !/\b(armband|herren|damen)?uhr\b|\bwatch\b/i.test(t))) return { match: null, reason: 'part' };
  if (MK_CLOCK.test(t)) return { match: null, reason: 'other_item' };
  if (/\bfunk(?:arm|uhr)|radio.?controlled/i.test(t)) return { match: null, reason: 'other_model' };
  if (MK_COPY.test(t)) return { match: null, reason: 'copy' };
  const brandOk = id.brand.length > 0 && id.brand.every((w) => words.includes(w));
  const modelOk = id.model.every((w) => words.includes(w));
  const refOk = !!id.ref && mkRefRe(id.ref).test(t);
  const calOk = !!id.caliber && mkCalRe(id.caliber).test(t);
  if (!brandOk && !refOk) return { match: null, reason: 'other_model' };
  if (id.caliber && !calOk) {
    const named = [...t.matchAll(/\b(?:cal(?:iber|ibre)?|kaliber)\b\.?\s*([a-z]{0,2}\d{3,4})/gi)];
    if (named.length) return { match: null, reason: 'other_caliber' };
  }
  let match = null;
  if (id.ref) match = refOk ? 'same' : calOk && brandOk && modelOk ? 'similar' : null;
  else if (id.caliber) match = calOk && brandOk && modelOk ? 'same' : null;
  else if (id.model.length) match = brandOk && modelOk ? 'same' : null;
  if (!match) return { match: null, reason: 'other_model' };
  const q = /\b(quar(t)?z|lcd)\b/i.test(t), a = /\bautomati[ckq]/i.test(t), m = /\b(handaufzug|hand.?w(ou|i)nd(ing)?|manual.?wind(ing)?|mechani(cal|sch\w*))\b/i.test(t);
  if ((id.movement === 'quartz' && !q && (a || m)) || (id.movement && id.movement !== 'quartz' && q && !a && !m)) return { match: null, reason: 'other_model' };
  if (id.era) {
    const tol = id.basis === 'model' ? 3 : 12;
    const bare = t.replace(MK_DATE_G, ' ').replace(id.ref ? new RegExp(mkRefRe(id.ref), 'giu') : /$^/, ' ');
    const ys = [...bare.matchAll(/(?<![\d.,\-/])(1[89]\d\d|20[0-3]\d)(s|er)?(?![\d.,]\d|\d|-\d{3})/g)].map((y) => [+y[1], y[2] ? +y[1] + 9 : +y[1]]);
    if (new Set(ys.map((y) => y[0])).size > 2) return { match: null, reason: 'summary' };
    if (ys.some(([lo, hi]) => hi < id.era[0] - tol || lo > id.era[1] + tol)) return { match: null, reason: 'other_era' };
  }
  return { match, reason: '' };
}

// ---------------------------------------------------------------- what the prices are
const MK_CUR = { 'us$': 'USD', '$': 'USD', usd: 'USD', '€': 'EUR', eur: 'EUR', euro: 'EUR', '£': 'GBP', gbp: 'GBP', chf: 'CHF', 'sfr.': 'CHF', 'c$': 'CAD', 'ca$': 'CAD', cad: 'CAD', 'a$': 'AUD', 'au$': 'AUD', aud: 'AUD', 'r$': 'BRL', brl: 'BRL', 'hk$': 'HKD', hkd: 'HKD', '¥': 'JPY', jpy: 'JPY', pln: 'PLN', 'zł': 'PLN', sek: 'SEK', dkk: 'DKK', nok: 'NOK', czk: 'CZK', huf: 'HUF', inr: 'INR', '₹': 'INR' };
const MK_C = '(?:us ?\\$|ca? ?\\$|au? ?\\$|hk ?\\$|r ?\\$|\\$|€|£|¥|₹|zł|sfr\\.|(?<![a-z])(?:usd|euro?|gbp|chf|cad|aud|brl|hkd|jpy|pln|sek|dkk|nok|czk|huf|inr)(?![a-z]))';
const MK_N = "\\d{1,3}(?:[.,'’]\\d{3})+(?:[.,]\\d{1,2})?(?!\\d)|\\d+(?:[.,]\\d{1,2})?(?!\\d)";
const MK_MONEY = new RegExp(`(${MK_C})\\s?(${MK_N})(?!\\s?€)|(?<![\\d.,\\-/])(${MK_N})\\s?(${MK_C})(?!\\s?\\d)`, 'gi');
const MK_MON = '(?:jan(?:uar[y]?)?|feb(?:ruar[y]?)?|mar(?:ch)?|märz|apr(?:il)?|ma[yi]|june?|juni|july?|juli|aug(?:ust)?|sept?(?:ember)?|o[ck]t(?:ober)?|nov(?:ember)?|de[cz](?:ember)?)';
const MK_DATE = `(?:\\d{1,2}\\.?\\s+${MK_MON}\\.?,?\\s+20\\d\\d|${MK_MON}\\.?\\s+\\d{1,2},?\\s+20\\d\\d|${MK_MON}\\.?\\s+20\\d\\d|\\d{1,2}\\.\\d{1,2}\\.20\\d\\d|20\\d\\d-\\d\\d-\\d\\d)`;
const MK_DATE_G = new RegExp(`\\b${MK_DATE}`, 'gi');
const MK_MONTHS = { jan: 1, feb: 2, mar: 3, 'mär': 3, apr: 4, may: 5, mai: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, dez: 12 };

/** "May 21, 2026" / "21.05.2026" / "May 2026" -> "2026-05-21" / "2026-05"; '' for a bare year (that is the watch's year). */
export function saleDate(text, now = Date.now()) {
  for (const m of String(text || '').matchAll(MK_DATE_G)) {
    const s = m[0].toLowerCase(), y = s.match(/20\d\d/)[0];
    let mo, d;
    if (/^20\d\d-/.test(s)) [, mo, d] = s.split('-').map(Number);
    else if (/^\d+\.\d+\./.test(s)) [d, mo] = s.split('.').map(Number);
    else { mo = MK_MONTHS[s.match(/[a-zä]{3}/)?.[0]]; d = +(s.replace(y, '').match(/\d{1,2}/)?.[0] || 0); }
    if (!mo || mo > 12 || d > 31) continue;
    const iso = `${y}-${String(mo).padStart(2, '0')}${d ? '-' + String(d).padStart(2, '0') : ''}`;
    if (+y >= 2015 && Date.parse(iso) <= now + 86400000) return iso;
  }
  return '';
}

const mkNum = (x) => {
  let s = x.replace(/['’]/g, '');
  const dec = s.match(/[.,](\d{1,2})$/);
  if (dec) s = s.slice(0, dec.index).replace(/[.,]/g, '') + '.' + dec[1];
  else s = s.replace(/[.,]/g, '');
  return Number(s);
};
/** Every amount of money in the text, with its position. */
export function moneyTokens(text) {
  const out = [];
  for (const m of String(text || '').matchAll(MK_MONEY)) {
    const currency = MK_CUR[(m[1] || m[4]).toLowerCase().replace(/\s/g, '')], price = mkNum(m[2] || m[3]);
    if (currency && price > 0) out.push({ price, currency, at: m.index, end: m.index + m[0].length, raw: m[0] });
  }
  return out;
}

const MK_SHIP = '(?:shipping|postage|delivery|versand(?:kosten)?|lieferung|porto|livraison|frais de port|spedizione|env[ií]o|frete|verzending|customs|import (?:fees|charges)|buyer protection|käuferschutz)';
const MK_NOT = [
  ['shipping', new RegExp(`(?:\\+|${MK_SHIP}(?:\\s*(?:to|nach|from|cost|costs|for|ab|:)[^.]{0,20})?)\\s*[:(]?\\s*$`, 'i'), new RegExp(`^\\s*(?:for\\s+|de\\s+|di\\s+)?(?:standard\\s+|expedited\\s+|international\\s+)?${MK_SHIP}`, 'i')],
  ['estimate', /(?:(?<!beat |missed )\best(?:imate[ds]?|imation|\.)?|sch[äa]tz(?:preis|wert|ung)|taxe|stima)\b[^.]{0,25}$/i, /^\s*\(?(?:estimate|est\.)/i],
  ['range', new RegExp(`(?:${MK_N})\\s?${MK_C}?\\s*(?:-|–|—|to|bis|à)\\s*$`, 'i'), new RegExp(`^\\s*(?:-|–|—|to|bis|à)\\s*(?:${MK_C})?\\s?\\d`, 'i')],
  ['discount', /(?:\b(?:save|saving|coupon|rabatt|discount|spare?n?|cashback|voucher|gutschein|you save)\b|-)\W*$/i, /^\s*(?:off\b|rabatt|discount|coupon|gespart|sparen|cashback)/i],
  ['old_price', /\b(?:was|statt|uvp|rrp|msrp|retail(?: price)?|list price|original(?: price)?|regular price|before|neupreis|instead of|null)\W*$/i, null],
  ['instalment', /(?:\d\s*x|payments? of|instal+ments? of|raten (?:zu|von)|monthly)\s*$/i, /^\s*(?:\/|per |pro |a |x )\s*(?:mo\b|month|monat|mois)/i],
  ['open_bid', /\b(?:current bid|aktuelles gebot|starting (?:bid|price)|startpreis|opening bid|next bid|gebot)\b[^.]{0,15}$/i, /^\s*(?:\d+\s*)?(?:gebote?\b|bids?\b|ench[èe]res|time left|noch \d)/i],
  ['from_price', /\b(?:from|over|above|under|up to|ab|starting at|unter|bis zu|between|zwischen)\s*$/i, null],
  ['guide', /\b(?:average|median|avg\.?|market (?:value|price)|price range|durchschnitt\w*|marktwert|worth|valued at|value of)\b[^.]{0,30}$/i, /^\s*(?:average|on average|durchschnittlich)/i],
];
const MK_SOLD = /(?:\b(?:sold(?: for| at| price)?|hammer(?: price)?|zuschlag(?:spreis)?|verkauft(?: f[üu]r)?|vendue?(?: [àa])?|reali[sz]ed(?: price)?|winning bid|final bid|endpreis|venduto)\b)\W*$/i;
const MK_UNSOLD = /(?:(?<![\d.,\-])\d{1,3}\+?\s*sold|\b(?:not sold|unsold|nicht verkauft)\b)\W*$/i;
const MK_SINGLE = /--id\d+\.htm|\/s-anzeige\/|\/products?\/|\/produkte?\/|\/listing\/\d|catawiki\.[a-z]+\/(?:[a-z]{2}\/)?l\/|\/item\/\d/i;
const MK_MORE = /\b(similar (?:items|watches|products|listings)|related (?:items|products|watches)|you may also like|das könnte|ähnliche|recommended|people also|customers also|more from this|weitere anzeigen|recently viewed|produits similaires)\b/i;
// the words that belong to the next price: after the last section break and after the previous item's delivery/offer line
const mkCut = (seg) => {
  const last = seg.split(/\[\.\.\.\]|#{1,}|\n|Beliebt\b|Sponsored|Gesponsert/).pop().slice(-280);
  const parts = last.split(/\b(?:Versand|Beobachter|Preisvorschlag|P&P|Best Offer|Buy It Now|VB|shipping|delivery|watching)\b/i);
  while (parts.length > 1 && mkWords(parts[parts.length - 1]).length < 3) parts.pop();
  return parts.pop();
};
const mkTitle = (x) => String(x).replace(/Opens in a new window or tab/gi, ' ').replace(/(?:Pre-?Owned|Refurbished|Gebraucht|Privat|Gewerblich)\b/g, ' ').replace(/\]\([^)]*\)|[\[\]\\|]+/g, ' ').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+/u, '').trim().slice(-140);

/** One search result -> prices whose own text names this watch, plus what was rejected and why. */
export function listingsFromResult(r, id, now = Date.now()) {
  const accepted = [], rejected = [];
  // bids glued to a price in the page text: "87,810 Gebote" is 87,81 and 0 bids
  const body = String(r.text || r.snippet || '').replace(/([.,]\d{2})(\d{1,3})\s*(Gebote?|bids?|out of)\b/gi, '$1 $2 $3').replace(/\s+/g, ' ');
  const base = { title: String(r.title || '').slice(0, 160), site: siteName(r.url), url: r.url };
  const classify = (tok, text) => {
    const before = text.slice(Math.max(0, tok.at - 60), tok.at), after = text.slice(tok.end, tok.end + 40);
    for (const [why, b, a] of MK_NOT) if (b?.test(before) || a?.test(after)) return why;
    if (/\(=\s*$|≈\s*$|approx\.?\s*$|ca\.\s*$/i.test(before)) return 'conversion';
    return '';
  };
  const kindOf = (tok, text) => {
    const before = text.slice(Math.max(0, tok.at - 40), tok.at), after = text.slice(tok.end, tok.end + 14);
    return !MK_UNSOLD.test(before) && (MK_SOLD.test(before) || /^\s*(?:sold|verkauft|vendu)\b(?!\s*(?:by|out))/i.test(after)) ? 'sold' : 'asking';
  };
  if (MK_SINGLE.test(r.url)) {
    const more = body.search(MK_MORE), text = more > 80 ? body.slice(0, more) : body;
    const m = matchListing(`${r.title} ${text.slice(0, 700)}`, id);
    const own = `${r.title} . ${text}`, toks = moneyTokens(own);
    if (!toks.length) return { accepted, rejected };
    if (!m.match) { rejected.push({ ...base, price: toks[0].price, currency: toks[0].currency, reason: m.reason }); return { accepted, rejected }; }
    const good = [];
    for (const k of toks) { const why = classify(k, own); if (why) rejected.push({ ...base, price: k.price, currency: k.currency, reason: why }); else good.push(k); }
    // one page = one listing = one price: the labelled one, else the first
    const best = good.find((k) => /\b(?:price|preis|prix|sale price|buy now|sofort-?kaufen|sold(?: for)?|final bid)\W*$/i.test(own.slice(Math.max(0, k.at - 24), k.at))) || good[0];
    if (!best) return { accepted, rejected };
    const kind = kindOf(best, own);
    if (/catawiki\./.test(r.url) && kind !== 'sold') { rejected.push({ ...base, price: best.price, currency: best.currency, reason: 'open_bid' }); return { accepted, rejected }; }
    accepted.push({ ...base, price: best.price, currency: best.currency, kind, match: m.match, date: kind === 'sold' ? saleDate(own.slice(best.at - 80 > 0 ? best.at - 80 : 0, best.end + 120), now) : '', single: true, text: base.title });
    return { accepted, rejected };
  }
  // a page with many items: each price must be described by the words between it and the price before it
  const toks = moneyTokens(body);
  if (/forum|reddit\./i.test(base.url)) { // threads stay online for years: their prices are old and undated
    for (const k of toks) rejected.push({ ...base, price: k.price, currency: k.currency, reason: 'forum' });
    return { accepted, rejected };
  }
  let from = 0, lastOwn = '';
  for (const k of toks) {
    const own = mkCut(body.slice(from, k.at)).trim();
    from = k.end;
    const why = classify(k, body);
    if (why) { rejected.push({ ...base, price: k.price, currency: k.currency, reason: why }); continue; }
    const m = matchListing(own, id);
    if (!m.match) { rejected.push({ ...base, price: k.price, currency: k.currency, reason: m.reason, text: own.slice(-120) }); lastOwn = ''; continue; }
    lastOwn = own;
    const kind = kindOf(k, body), next = toks.find((x) => x.at > k.at);
    const tail = body.slice(k.end, Math.min(k.end + 140, next ? next.at : Infinity)).split('[...]')[0];
    const house = kind === 'sold' && tail.match(/^\s*Auction\s+([^•]{3,40}?)\s*•/)?.[1];
    accepted.push({ ...base, title: house ? `Sold at ${house}` : mkTitle(own), price: k.price, currency: k.currency, kind, match: m.match, date: kind === 'sold' ? saleDate(tail, now) : '', single: false, text: own });
  }
  return { accepted, rejected };
}

const mkSim = (a, b) => { const A = new Set(mkWords(a)), B = new Set(mkWords(b)); let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.max(1, A.size + B.size - n); };
const mkListingId = (u) => (String(u).match(/\/itm\/(?:[^/?]*\/)?(\d{9,})/) || String(u).match(/--id(\d+)/) || String(u).match(/\/l\/(\d+)/) || [])[1] || '';

/** Several searches -> one entry per page; when both returned the page, their excerpts are joined. */
export function mergeResults(runs) {
  const by = new Map();
  for (const x of (runs || []).flat()) {
    const k = String(x?.url || '').replace(/[?#].*$/, '');
    if (!/^https:\/\//.test(k)) continue;
    const had = by.get(k), text = String(x.text || '');
    if (!had) by.set(k, { title: String(x.title || ''), url: x.url, text });
    else if (!had.text.includes(text)) had.text += ' [...] ' + text;
  }
  return [...by.values()];
}

/** All results -> independent listings of this watch. The same lot seen twice (other site, other language) counts once. */
export function marketListings(results, p, now = Date.now()) {
  const id = marketIdentity(p), used = [], rejected = [];
  if (!id.basis) return { id, used, rejected };
  for (const r of results || []) {
    const x = listingsFromResult(r, id, now);
    rejected.push(...x.rejected);
    for (const a of x.accepted) {
      if (a.kind === 'sold' && a.date && Date.parse(a.date) < now - 5 * 365.25 * 86400000) { rejected.push({ ...a, reason: 'old_sale' }); continue; }
      const lid = mkListingId(a.url);
      const twin = used.find((b) => (lid && lid === mkListingId(b.url)) || (a.single && b.single && a.url.replace(/[?#].*$/, '') === b.url.replace(/[?#].*$/, ''))
        || (a.currency === b.currency && Math.abs(a.price - b.price) <= 0.04 * b.price && (mkSim(a.text, b.text) >= 0.6 || (a.date && a.date === b.date))));
      if (twin) { rejected.push({ ...a, reason: 'duplicate' }); if (a.single && !twin.single) Object.assign(twin, a); continue; }
      used.push(a);
    }
  }
  return { id, used, rejected };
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

/** v2.6. An undated sale is shown but never counted: it could be ten years old. Independent listings (any currency) -> EUR range, or no range at all when there are too few to trust. */
export function summarizeMarket(sources, fx = MARKET_FX_FALLBACK, rejected = []) {
  const rates = fx?.rates || MARKET_FX_FALLBACK.rates;
  const conv = [], out = [...rejected];
  for (const s of sources || []) {
    const r = rates[s.currency];
    if (!r) { out.push({ ...s, reason: 'currency' }); continue; }
    const { text, single, ...keep } = s;
    conv.push({ ...keep, price_eur: Math.round(s.price * r * 100) / 100 });
  }
  const pool = (k) => conv.filter((s) => s.kind === k && s.match !== 'similar' && (k !== 'sold' || s.date));
  const trim = (list) => { // outliers: below 0.4x or above 2.5x the median
    const m = q(list.map((s) => s.price_eur).sort((a, b) => a - b), 0.5);
    return list.filter((s) => s.price_eur >= 0.4 * m && s.price_eur <= 2.5 * m);
  };
  const sold = trim(pool('sold')), asking = trim(pool('asking'));
  let basis = 'none', used = [], wide = false;
  for (const [k, list, min] of [['sold', sold, MARKET_MIN_SOLD], ['asking', asking, MARKET_MIN_ASKING]]) {
    if (basis !== 'none' || list.length < min) continue;
    const v = list.map((s) => s.price_eur).sort((a, b) => a - b);
    if (q(v, 0.75) > 3 * q(v, 0.25)) { wide = true; continue; } // prices this far apart are not one market
    basis = k; used = list;
  }
  const v = used.map((s) => s.price_eur).sort((a, b) => a - b);
  if (basis !== 'none') for (const s of pool(basis)) if (!used.includes(s)) out.push({ ...s, reason: 'outlier' });
  const status = basis !== 'none' ? 'ok' : conv.length ? 'few' : 'none';
  const order = { sold: 0, asking: 1, guide: 2 };
  const show = status === 'ok' ? conv.filter((s) => used.includes(s) || (s.kind !== basis && s.match !== 'similar')) : conv;
  const m = q(v, 0.5) || 0; // most typical first, newest sale first
  const list = show.map((s) => ({ ...s, used: used.includes(s) })).sort((a, b) => (b.used - a.used) || ((a.match === 'similar') - (b.match === 'similar')) || (order[a.kind] - order[b.kind])
    || (a.kind === 'sold' ? String(b.date).localeCompare(String(a.date)) : Math.abs(a.price_eur - m) - Math.abs(b.price_eur - m))).slice(0, 40);
  const reasons = {};
  for (const s of out) reasons[s.reason] = (reasons[s.reason] || 0) + 1;
  const converted = [...new Set(list.filter((s) => s.currency !== 'EUR').map((s) => s.currency))];
  return {
    status, basis, n: used.length, found: conv.length,
    low: q(v, 0.25), mid: q(v, 0.5), high: q(v, 0.75), currency: 'EUR',
    too_wide: wide, min_needed: { sold: MARKET_MIN_SOLD, asking: MARKET_MIN_ASKING },
    rejected: out.length, rejected_reasons: reasons,
    fx_note: converted.length ? `Converted ${converted.join(', ')} to EUR at ${fx?.source || 'fixed'} rates of ${fx?.date || 'today'}.` : null,
    sources: list,
  };
}

export function marketBasisLabel(basis, n) {
  return ({ sold: `${n} sold results`, asking: `${n} asking price${n === 1 ? '' : 's'} (not sold)` })[basis] || 'too few prices for a range';
}
