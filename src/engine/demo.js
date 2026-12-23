// engine/demo.js (Builder B). Scripted, no-network engine (DESIGN_SPEC §7).
// ?fail=429|401|402|network|bad_output|empty forces each error state.
import { LoupeError, cropBox } from '../lib/util.js';
import { normalize, normalizeTray, stagePartial, STAGES } from '../lib/schema.js';
import { cleanPieces, newItem, MULTI_TEXT } from '../lib/multi.js';
import { DEMO_IMG } from '../assets/demo/images.js';

/** Stage times in ms after Scan (§7). */
export const DEMO_TIMINGS = { identify: 700, originality: 1300, condition: 1900, resale: 3200, done: 3500, tray: 1200 };

/** Three items, one per verdict. Values marked illustrative unless sourced (see CREDITS.md). */
export const DEMO_ITEMS = [
  {
    id: 'ruhla',
    ask: 5,
    expect: 'BUY',
    img: DEMO_IMG.ruhla,
    raw: {
      category: 'watch',
      name: 'Ruhla Eurochron service watch',
      maker_or_issuer: 'VEB Uhrenwerke Ruhla',
      origin: 'East Germany',
      year_or_period: '1980s',
      reference: 'Eurochron quartz, Ministry of the Interior 30-year award',
      confidence: 'high',
      confidence_pct: 85,
      // Photo: dial on the left half, engraved case back on the right half.
      item_box: [270, 20, 730, 490],
      checks: [
        { label: 'Logo & font', status: 'ok', note: 'Ruhla and Eurochron print match period dials', box_2d: [320, 160, 450, 360], photo: 0 },
        { label: 'Date window', status: 'ok', note: 'Date aperture and frame look factory', box_2d: [430, 300, 560, 460], photo: 0 },
        { label: 'Crown', status: 'ok', note: 'Period crown, unsigned as issued', box_2d: [400, 410, 590, 540], photo: 0 },
        { label: 'Case back engraving', status: 'ok', note: 'GDR emblem and award text, engraved not printed', box_2d: [290, 560, 700, 950], photo: 0 },
      ],
      condition_grade: 'Good, light wear on the gold plating',
      condition_pct: 78,
      condition_notes: ['Light wear on the bracelet links', 'Dial clean, no water damage', 'Case back engraving crisp'],
      authenticity_checks: ['Open the back: the movement should be a Ruhla quartz calibre', 'Award engravings are copied: check the depth of the cut'],
      photos_to_add: ['The movement', 'Side view of the case and crown'],
      currency: 'USD',
      value_low: 200,
      value_mid: 220,
      value_high: 240,
      dealer_buy_price: 110,
      private_sale_price: 210,
      retail_ask_price: 290,
      value_drivers: ['GDR award engraving (Ministry of the Interior)', 'Original dial and bracelet', 'East German collector demand'],
      where_to_sell: ['eBay (watches)', 'GDR militaria collectors', 'Watch forums'],
      negotiation_hint: 'Ask if it still runs and when the battery was last changed',
      summary: 'An East German Ruhla Eurochron given for 30 years of service in the Ministry of the Interior. At five dollars it is a clear flip.',
      sources: [],
      price_basis: 'model_estimate',
      illustrative: true,
    },
  },
  {
    id: 'note',
    ask: 12,
    expect: 'NEGOTIATE',
    img: DEMO_IMG.note,
    raw: {
      category: 'banknote',
      name: 'US $1 Silver Certificate 1957, star note',
      maker_or_issuer: 'United States, Bureau of Engraving and Printing',
      origin: 'United States',
      year_or_period: 'Series 1957',
      reference: 'Fr. 1619*, serial *98898428A',
      confidence: 'medium',
      confidence_pct: 60,
      item_box: [20, 5, 985, 995],
      checks: [
        { label: 'Star & serial', status: 'ok', note: 'Star prefix and blue serials, correct for a replacement note', box_2d: [250, 600, 400, 820], photo: 0 },
        { label: 'Blue seal', status: 'ok', note: 'Blue Treasury seal, sharp points', box_2d: [440, 660, 700, 785], photo: 0 },
        { label: 'Portrait detail', status: 'ok', note: 'Fine engraving on Washington, not a print', box_2d: [270, 390, 830, 590], photo: 0 },
        { label: 'Series date', status: 'ok', note: 'Series 1957 with Priest and Anderson signatures', box_2d: [640, 600, 790, 770], photo: 0 },
        { label: 'Paper & folds', status: 'warn', note: 'Looks crisp, but check for a pressed fold', box_2d: [100, 40, 900, 330], photo: 0 },
      ],
      condition_grade: 'About uncirculated (AU)',
      condition_pct: 82,
      condition_notes: ['Crisp paper, strong colour', 'Possible light handling at the left edge'],
      authenticity_checks: ['Look for red and blue fibres in the paper', 'No watermark or security thread is correct for this note'],
      photos_to_add: ['The back of the note', 'A raking-light shot to show folds'],
      currency: 'USD',
      value_low: 22,
      value_mid: 30,
      value_high: 40,
      dealer_buy_price: 12,
      private_sale_price: 26,
      retail_ask_price: 45,
      value_drivers: ['Star (replacement) note', 'Crisp, near-uncirculated paper', 'Folds cut the value in half'],
      where_to_sell: ['eBay (paper money)', 'Local coin shop', 'Banknote shows'],
      negotiation_hint: 'Point out the handling at the left edge; open under ten',
      summary: 'A 1957 $1 silver certificate star note in high grade. Worth more than a regular note, but only a small flip at this price.',
      sources: [],
      price_basis: 'model_estimate',
      illustrative: true,
    },
  },
  {
    id: 'coin',
    ask: 120,
    expect: 'PASS',
    img: DEMO_IMG.coin,
    raw: {
      category: 'coin',
      name: 'Morgan silver dollar 1921',
      maker_or_issuer: 'United States Mint',
      origin: 'United States',
      year_or_period: '1921',
      reference: 'KM# 110',
      confidence: 'high',
      confidence_pct: 85,
      item_box: [30, 90, 955, 940],
      checks: [
        { label: 'Date & font', status: 'ok', note: '1921 date, correct digit shapes', box_2d: [800, 360, 930, 620], photo: 0 },
        { label: 'Legend lettering', status: 'ok', note: 'E PLURIBUS UNUM sharp and evenly spaced', box_2d: [40, 150, 300, 850], photo: 0 },
        { label: 'Portrait relief', status: 'ok', note: 'Liberty head looks struck, not cast', box_2d: [150, 240, 820, 800], photo: 0 },
        { label: 'Rim & denticles', status: 'ok', note: 'Even rim, no seam line', box_2d: [100, 90, 900, 250], photo: 0 },
      ],
      condition_grade: 'AU-58',
      condition_pct: 70,
      condition_notes: ['Light wear on the cheek and hair', 'Original lustre, no cleaning marks visible'],
      authenticity_checks: ['Weigh it: 26.73 g', 'Silver is not magnetic', 'Check the reverse for a mint mark (none, D or S)'],
      photos_to_add: ['The reverse, with the mint mark', 'The edge'],
      currency: 'USD',
      value_low: 45,
      value_mid: 55,
      value_high: 70,
      dealer_buy_price: 38,
      private_sale_price: 52,
      retail_ask_price: 75,
      value_drivers: ['Silver content sets a floor', '1921 is the most common Morgan date', 'Mint mark and grade drive premiums'],
      where_to_sell: ['Local coin shop', 'eBay (coins)', 'Coin shows'],
      negotiation_hint: 'Common date: the asking price is about double the going rate',
      summary: 'A 1921 Morgan dollar in about uncirculated condition, the most common date. The asking price is far above resale.',
      sources: [],
      price_basis: 'model_estimate',
      illustrative: true,
    },
  },
];

/** Six early wristwatches on a display shelf (CC0 photo); one best match. */
export const DEMO_TRAY = {
  img: DEMO_IMG.tray,
  raw: {
    summary: 'Market scan · 6 watches / 1 match',
    currency: 'USD',
    items: [
      { guess: 'Enamel-dial wristlet, c. 1915', est_low: 120, est_high: 220, score: 0.45, box_2d: [209, 185, 476, 270], note: 'Converted fob watch, porcelain dial' },
      { guess: 'Gold wristwatch with diamond bezel', est_low: 400, est_high: 700, score: 0.9, box_2d: [371, 272, 650, 352], note: 'Check this one: gold and diamonds' },
      { guess: 'Open hunter, movement showing', est_low: 60, est_high: 120, score: 0.3, box_2d: [601, 341, 858, 484], note: 'Lid hinge looks loose' },
      { guess: 'Rose-gold wristwatch, leather strap', est_low: 150, est_high: 260, score: 0.5, box_2d: [70, 640, 777, 719], note: 'Strap is a later replacement' },
      { guess: 'Engraved silver hunter wristlet', est_low: 90, est_high: 160, score: 0.4, box_2d: [510, 723, 858, 871], note: 'Engraving worn' },
      { guess: 'Movement on black strap, case missing', est_low: 20, est_high: 50, score: 0.1, box_2d: [650, 104, 928, 219], note: 'Parts only' },
    ],
  },
  demo_id: { 2: 'tray-best' }, // tray item label -> demo item id for the focus scan
};

/** Focus scan of the tray's best item (used with opts.demoId 'tray-best'; not in the shutter cycle).
 * Boxes are relative to the crop of tray item 2. */
export const DEMO_TRAY_FOCUS = {
  id: 'tray-best',
  ask: null,
  expect: null,
  img: DEMO_IMG.tray,
  raw: {
    category: 'watch',
    name: 'Gold wristwatch with diamond-set bezel',
    maker_or_issuer: 'Unsigned (Swiss movement likely)',
    origin: 'Switzerland or Germany',
    year_or_period: 'c. 1910s',
    reference: 'Early ladies’ wristwatch on expanding bracelet',
    confidence: 'medium',
    confidence_pct: 60,
    item_box: [300, 50, 700, 950],
    checks: [
      { label: 'Bezel stones', status: 'ok', note: 'Old-cut stones set in the gold bezel', box_2d: [325, 70, 675, 930], photo: 0 },
      { label: 'Dial & hands', status: 'ok', note: 'Silvered dial, blued hands, period style', box_2d: [400, 250, 600, 750], photo: 0 },
      { label: 'Bracelet', status: 'warn', note: 'Bracelet may be a later replacement', box_2d: [0, 200, 330, 800], photo: 0 },
      { label: 'Crown', status: 'unknown', note: 'Too small to judge in this photo', box_2d: [420, 780, 580, 1000], photo: 0 },
    ],
    condition_grade: 'Good, light dial ageing',
    condition_pct: 70,
    condition_notes: ['Dial shows even ageing', 'Gold case has light wear'],
    authenticity_checks: ['Look for gold hallmarks inside the case back', 'Test the stones'],
    photos_to_add: ['Inside the case back (hallmarks)', 'The movement'],
    currency: 'USD',
    value_low: 400,
    value_mid: 520,
    value_high: 700,
    dealer_buy_price: 300,
    private_sale_price: 480,
    retail_ask_price: 850,
    value_drivers: ['Gold content', 'Diamond-set bezel', 'Early wristwatch history'],
    where_to_sell: ['Catawiki', 'Jewellery auctions', 'eBay (watches)'],
    negotiation_hint: 'Ask to see the hallmarks before you talk price',
    summary: 'An early gold ladies’ wristwatch with a diamond-set bezel. Gold and stones alone make it the best piece on the tray.',
    sources: [],
    price_basis: 'model_estimate',
    illustrative: true,
  },
};

/** v2.7 one-shot demo: the same tray photo, item by item, ending in every state the UI has to show. Values are samples. */
export const DEMO_MULTI = [
  { box_2d: [70, 640, 777, 719], name: 'Rose-gold wristwatch on a leather strap', low: 150, high: 260, end: 'done', year: 'c. 1920s', note: 'The strap is a later replacement' },
  { box_2d: [209, 185, 476, 270], name: 'Wristlet with enamel dial', low: 120, high: 220, end: 'done', year: 'c. 1915', note: 'Porcelain dial, wire lugs' },
  { box_2d: [371, 272, 650, 352], focus: true, low: 400, high: 700, end: 'done' },
  { box_2d: [510, 723, 858, 871], name: 'Engraved silver hunter wristlet', low: 90, high: 160, end: 'waiting', year: 'c. 1910s', note: 'Engraving is worn' },
  { box_2d: [601, 341, 858, 484], name: 'Open hunter watch, movement showing', end: 'done', year: 'c. 1910s', note: 'The lid hinge looks loose' },
  { box_2d: [650, 104, 928, 219], end: 'unsure' },
];
/** ms after the shutter: boxes, first reading, then one more piece every `step`. */
export const DEMO_MULTI_TIMINGS = { boxes: 900, read: 1000, step: 350, price: 700 };
const DEMO_SOURCE = { name: 'Sample value, not a real price', url: null };

let demoCursor = 0;

function demoFail() {
  try { return new URLSearchParams(location.search).get('fail'); } catch { return null; }
}

function demoWait(ms, signal) {
  return new Promise((res, rej) => {
    if (signal?.aborted) return rej(new LoupeError('aborted'));
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); rej(new LoupeError('aborted')); }, { once: true });
  });
}

/** The item the next appraise() without opts.demoId will return (does not advance). */
export function nextDemoItem() {
  return DEMO_ITEMS[demoCursor % DEMO_ITEMS.length];
}

/** Demo photo as a Blob (for the still and the thumbnail). */
export async function demoImageBlob(id) {
  const src = id === 'tray' || id === 'tray-best' ? DEMO_TRAY.img : (DEMO_ITEMS.find((x) => x.id === id) || DEMO_ITEMS[0]).img;
  const r = await fetch(src);
  return r.blob();
}

function demoThrowFor(code) {
  if (code === '429') throw new LoupeError('rate_limited', 'Free limit reached. Try again in 40 s.', 40);
  if (code === '401') throw new LoupeError('bad_key');
  if (code === 'network' || code === 'cors') throw new LoupeError(code);
}

function demoAnalysis(d, currency) {
  const raw = d.focus ? DEMO_TRAY_FOCUS.raw : {
    category: 'watch', name: d.name, year_or_period: d.year, confidence: 'medium', confidence_pct: 60,
    checks: [{ label: 'Visible detail', status: 'ok', note: d.note }], condition_notes: [d.note],
    photos_to_add: ['The movement', 'Inside the case back'], currency: 'USD', value_low: d.low, value_mid: d.low && (d.low + d.high) / 2, value_high: d.high,
    summary: d.low ? 'Sample result with a sample value.' : 'Sample result: no price was found for this one.', price_basis: 'model_estimate', illustrative: true,
  };
  return normalize(raw, { currency, engine: 'demo' });
}
const demoValue = (a) => (a.value_mid == null ? null : { low: a.value_low, mid: a.value_mid, high: a.value_high, currency: a.currency, basis: 'sample', source: { ...DEMO_SOURCE }, checked_at: null, sample: true });

export function createDemoEngine(settings = {}) {
  return {
    id: 'demo',
    label: 'Demo, sample results',
    caps: { grounding: false, boxes: true },

    async appraise(images, opts = {}, onStage = () => {}) {
      const fail = demoFail();
      let item = opts.demoId === 'tray-best' ? DEMO_TRAY_FOCUS : DEMO_ITEMS.find((x) => x.id === opts.demoId);
      if (!item) { item = DEMO_ITEMS[demoCursor % DEMO_ITEMS.length]; demoCursor++; }
      const raw = { ...item.raw };
      if (fail === '402') { raw.notice = 'no_credits'; }
      const a = normalize(raw, {
        currency: opts.currency || 'USD',
        engine: 'demo',
        ask: opts.ask !== undefined ? opts.ask : item.ask,
        kind: opts.kind,
      });
      a.demo_id = item.id;
      let t = 0;
      for (const stage of STAGES) {
        await demoWait(DEMO_TIMINGS[stage] - t, opts.signal);
        t = DEMO_TIMINGS[stage];
        if (stage === 'identify') demoThrowFor(fail);
        if (stage === 'condition' && fail === 'bad_output') throw new LoupeError('bad_output');
        onStage(stage, stagePartial(a, stage));
      }
      await demoWait(DEMO_TIMINGS.done - t, opts.signal);
      return a;
    },

    async scanTray(image, opts = {}) {
      const fail = demoFail();
      await demoWait(DEMO_TIMINGS.tray, opts.signal);
      demoThrowFor(fail);
      const tray = normalizeTray(fail === 'empty' ? { items: [] } : DEMO_TRAY.raw, { currency: opts.currency || 'USD', engine: 'demo', sample: true });
      for (const it of tray.items) it.demo_id = DEMO_TRAY.demo_id[it.label] || null;
      return tray;
    },

    /** v2.7: opts.demoId of a single sample -> 'single'; anything else -> the six watches, step by step. */
    async scanAuto(image, opts = {}) {
      const fail = demoFail(), one = DEMO_ITEMS.find((x) => x.id === opts.demoId);
      if (one) {
        await demoWait(100, opts.signal);
        demoThrowFor(fail);
        const it = newItem({ kind: one.raw.category, box_2d: one.raw.item_box }, 0);
        return { mode: 'single', items: [{ ...it, demo_id: one.id }], more: 0 };
      }
      await demoWait(DEMO_MULTI_TIMINGS.boxes, opts.signal);
      demoThrowFor(fail);
      const { pieces, more } = cleanPieces(fail === 'empty' ? [] : DEMO_MULTI.map((d) => ({ kind: 'watch', box_2d: d.box_2d })));
      if (!pieces.length) return { mode: 'single', items: [], more: 0 };
      const items = pieces.map((p, i) => ({ ...newItem(p, i), sample: DEMO_MULTI.findIndex((d) => String(d.box_2d) === String(p.box_2d)) }));
      const tell = () => { try { opts.onItems?.(items.map((x) => ({ ...x }))); } catch (e) { console.error(e); } };
      tell();
      for (const it of items) { try { it.crop = image ? await cropBox(image, it.box_2d, { pad: 0.08, max: 1024 }) : null; } catch { it.crop = null; } it.status = 'reading'; }
      tell();
      await demoWait(DEMO_MULTI_TIMINGS.read, opts.signal);
      for (const [i, it] of items.entries()) {
        const d = DEMO_MULTI[it.sample], bad = i === 0 && fail === 'item';
        if (bad) Object.assign(it, { status: 'error', message: MULTI_TEXT.failed });
        else if (d.end === 'unsure') Object.assign(it, { status: 'unsure', message: MULTI_TEXT.small });
        else {
          it.analysis = demoAnalysis(d.end === 'waiting' ? { ...d, low: null, high: null } : d, opts.currency || 'USD');
          it.name = it.analysis.name;
          if (d.end === 'waiting') Object.assign(it, { status: 'waiting', wait: 'price', message: MULTI_TEXT.tap_price });
          else { it.status = 'pricing'; tell(); await demoWait(DEMO_MULTI_TIMINGS.step, opts.signal); Object.assign(it, { status: 'done', value: demoValue(it.analysis), message: d.low ? null : MULTI_TEXT.no_price }); }
        }
        tell();
        await demoWait(DEMO_MULTI_TIMINGS.step, opts.signal);
      }
      return { mode: 'multi', items: items.map((x) => ({ ...x })), more };
    },

    async scanItem(item, opts = {}) {
      const d = DEMO_MULTI[item.sample], it = { ...item, message: null };
      const tell = () => { try { opts.onItem?.({ ...it }); } catch (e) { console.error(e); } };
      it.status = item.analysis ? 'pricing' : 'reading'; tell();
      await demoWait(DEMO_MULTI_TIMINGS.price, opts.signal);
      if (!d || d.end === 'unsure') return Object.assign(it, { status: 'unsure', message: MULTI_TEXT.small });
      it.analysis = demoAnalysis(d, opts.currency || 'USD');
      return Object.assign(it, { status: 'done', name: it.analysis.name, value: demoValue(it.analysis), wait: undefined, message: d.low ? null : MULTI_TEXT.no_price });
    },

    /** Several waiting items at once; same as calling scanItem on each. */
    async scanItems(items, opts = {}) {
      const list = items.map((x) => ({ ...x }));
      for (const [i, it] of list.entries()) if (['waiting', 'error', 'found'].includes(it.status)) {
        list[i] = await this.scanItem(it, { ...opts, onItem: (x) => { list[i] = x; opts.onItems?.(list.slice()); } });
        opts.onItems?.(list.slice());
      }
      return list;
    },

    async test() {
      return { ok: true, model: 'demo' };
    },
  };
}
