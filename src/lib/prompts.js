// lib/prompts.js (Builder B). Prompts for the two-call plan (identify, then price) and the tray.
// Wording keeps the v1 appraiser prompt; JSON shapes match lib/schema.js.

const PR_KIND_TEXT = {
  watch: 'a vintage watch',
  banknote: 'a banknote',
  coin: 'a coin',
  auto: 'unknown: decide from the photos (watch, banknote, coin or other)',
};

const PR_CHECK_EXAMPLES = {
  watch: '"Logo & font", "Dial & hands", "Telemeter scale", "Pushers & crown", "Sub-dial", "Case back", "Movement"',
  banknote: '"Seal & serial", "Portrait detail", "Series date", "Paper & folds", "Security thread", "Watermark"',
  coin: '"Date & mint mark", "Lettering", "Portrait relief", "Rim & reeding", "Surface (cleaning)", "Weight & colour"',
  auto: '"Maker mark", "Lettering & font", "Main detail", "Edges", "Back side"',
};

function prCommon(opts = {}) {
  const kind = opts.kind || 'auto';
  return `Item type selected by user: ${PR_KIND_TEXT[kind] || PR_KIND_TEXT.auto}.
Target market: ${opts.market || 'US'}. Express all prices in ${opts.currency || 'USD'}.
User notes: ${(opts.notes || '').trim() || 'none'}.`;
}

const PR_IDENTIFY_JSON = `{"category":"watch|banknote|coin|other",
"name":"full identification, e.g. 'Ruhla chronograph' or 'USA $1 Silver Certificate 1957'",
"maker_or_issuer":"","origin":"country, e.g. 'East Germany'","year_or_period":"e.g. '1970s'",
"reference":"model ref / calibre / catalogue no. (Pick, KM, Fr.) / serial if visible",
"confidence":"high|medium|low","confidence_pct":0-100,
"item_box":[ymin,xmin,ymax,xmax],
"checks":[{"label":"short","status":"ok|warn|fail|unknown","note":"max 12 words","box_2d":[ymin,xmin,ymax,xmax],"photo":0}],
"condition_grade":"short grade in the field's own scale (e.g. 'VF-30', 'AU', 'Very good, original dial')",
"condition_pct":0-100,"condition_notes":["..."],
"authenticity_checks":["specific things to verify, common fakes or redials"],
"photos_to_add":["extra photos that would tighten the estimate"]}`;

const PR_PRICE_JSON = `{"currency":"ISO code","value_low":number,"value_mid":number,"value_high":number,
"dealer_buy_price":number,"private_sale_price":number,"retail_ask_price":number,
"value_drivers":["what pushes the price up or down"],
"where_to_sell":["best channels for this item"],
"negotiation_hint":"one short line the buyer can say at the stall, based on visible evidence",
"summary":"two sentences, plain English",
"sources":[{"title":"","url":"https://..."}]}`;

/** Call 1: vision, no search. Identify + originality checks pinned to regions + condition. */
export function identifyPrompt(opts = {}) {
  const kind = opts.kind || 'auto';
  return `You are an expert appraiser of vintage watches, banknotes and coins (numismatics and horology), checking a piece at a flea-market stall for a buyer who wants to resell it.
${prCommon(opts)}
Image 1 is the main photo${opts.imageCount > 1 ? `; images 2-${opts.imageCount} are extra views` : ''}.
Steps:
1) Identify the item as precisely as the photos allow (brand, model, reference, calibre; or country, denomination, series, catalogue number, year, mint mark). If uncertain, say so and set confidence low.
2) Run 3 to 6 originality checks you can actually see in the photos (for example ${PR_CHECK_EXAMPLES[kind] || PR_CHECK_EXAMPLES.auto}). For each give status ok|warn|fail|unknown, a short note (max 12 words), and box_2d = [ymin,xmin,ymax,xmax] normalised 0-1000 of the region you examined, on the photo given by "photo" (0 = first image). Use "fail" only for a clear red flag (replica, redial, wrong font, cast copy). Flag redials, refinished cases, cleaning, repairs or replicas.
3) Return item_box = [ymin,xmin,ymax,xmax] (0-1000) around the whole item in image 1.
4) Grade the visible condition honestly; condition_pct 0-100 (100 = mint).
5) If it is not a watch, banknote or coin, use category "other".
Do not estimate prices in this step.
Return ONLY a JSON object with these keys:
${PR_IDENTIFY_JSON}`;
}

/** Call 2: text only (plus web search where the engine has it). Prices for the identified item. */
export function pricePrompt(identified = {}, opts = {}) {
  const id = {
    category: identified.category, name: identified.name, maker_or_issuer: identified.maker_or_issuer,
    origin: identified.origin, year_or_period: identified.year_or_period, reference: identified.reference,
    confidence: identified.confidence, condition_grade: identified.condition_grade,
    condition_notes: identified.condition_notes, checks: (identified.checks || []).map((c) => `${c.label}: ${c.status}${c.note ? ' (' + c.note + ')' : ''}`),
  };
  const search = opts.search !== false;
  return `You are an expert appraiser of vintage watches, banknotes and coins, pricing a piece for a flea-market buyer who wants a realistic RESALE value.
${prCommon(opts)}
The item was identified from photos as:
${JSON.stringify(id, null, 1)}
${search
    ? 'Search recent SOLD prices (auction results, eBay sold, Chrono24, Heritage, dealer lists) for the same item in similar condition and base the range on them, not on asking prices. List the pages you used in sources.'
    : 'You cannot search the web: estimate from what you know of recent sold prices for this item in similar condition, not asking prices. Leave sources empty.'}
If the identification is uncertain, give the range for the most likely match and keep it wide. If it is not a collectible watch, banknote or coin, return null prices.
Return ONLY a JSON object with these keys:
${PR_PRICE_JSON}`;
}

/** Single-call variant (identify + price at once), for engines that prefer one call. */
export function fullPrompt(opts = {}) {
  return identifyPrompt(opts).replace('Do not estimate prices in this step.\n', `6) ${opts.search === false ? 'Estimate' : 'Search recent SOLD prices and estimate'} the resale value range.\n`)
    .replace(/Return ONLY a JSON object with these keys:\n[\s\S]*$/, `Return ONLY one JSON object that merges these two shapes:\n${PR_IDENTIFY_JSON}\n${PR_PRICE_JSON}`);
}

/** Shared wording of "find every piece" (the Worker has its own copy, tuned with tools/multi-eval.mjs). */
const PR_FIND = `Find every separate watch, coin and banknote in the photo, up to 40, in reading order.
One physical piece = one box: box_2d = [ymin,xmin,ymax,xmax] normalised 0-1000, tight around the WHOLE piece (a watch with its strap).
Pieces that touch, overlap or are rotated each get their own box. Never box a part of a piece, a group or a row.
Never box anything else: hands, price tags, labels, boxes, stands, holders, printed pictures, jewellery, tools.
A montage of the front and back of the SAME piece is one piece.`;

/** v2.7: one call for any photo. Lists the pieces and, if there is exactly one, reads it too. */
export function autoPrompt(opts = {}) {
  return `STEP 1. ${PR_FIND}
STEP 2. Only if there is exactly one piece, also fill "single" as described below. With none or several, leave "single" out.
Return ONLY a JSON object: {"pieces":[{"kind":"watch|coin|banknote|unknown","box_2d":[ymin,xmin,ymax,xmax]}],"single":{...}}
"single" is the answer to this task:
${identifyPrompt(opts)}`;
}

/** Tray: one photo of many items; box and name each. No prices, no ranking (v2.7). */
export function trayPrompt(opts = {}) {
  return `You help a flea-market buyer look at a table of vintage watches, banknotes and coins.
${prCommon(opts)}
${PR_FIND}
For each piece also give guess (a short name from what is visible, e.g. "Seiko 5 automatic") and note (max 8 words on what is visible). Never give a price, a value or a ranking.
Return ONLY a JSON object: {"summary":"e.g. 6 watches","items":[{"guess":"","box_2d":[ymin,xmin,ymax,xmax],"note":""}]}`;
}
