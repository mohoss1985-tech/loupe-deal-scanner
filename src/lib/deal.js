// lib/deal.js (Builder B). Deal maths: fees, max price to pay, opening offer, 4-state verdict.
// Pure functions, no DOM. Self-test: node tools/check.mjs

/** Seller fees, checked 2026-12-21 (eBay help page 4822, Chrono24 forum reports, Catawiki help).
 * tiers: [[upTo, rate], ...] applied marginally to the sale price. */
export const FEES = {
  checked: '2026-12-21',
  platforms: {
    ebay: {
      label: 'eBay',
      tiers: {
        watch: [[1000, 0.15], [7500, 0.065], [Infinity, 0.03]],
        coin: [[7500, 0.1325], [Infinity, 0.0235]],
        banknote: [[7500, 0.1325], [Infinity, 0.0235]],
        other: [[7500, 0.1325], [Infinity, 0.0235]],
      },
      orderFee: (price) => (price <= 10 ? 0.3 : 0.4),
    },
    chrono24: { label: 'Chrono24', tiers: { all: [[Infinity, 0.065]] }, orderFee: () => 0 },
    catawiki: { label: 'Catawiki', tiers: { all: [[Infinity, 0.125]] }, orderFee: () => 0 },
  },
};

export const DEAL_DEFAULTS = { platform: 'ebay', fee_pct: null, shipping: 8, roi: 0.5 };

const DL_ROUND = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);

/** Fee amount for a sale price on a platform/category. Returns {fee, orderFee, pct}. */
export function feeFor(price, category, platform = 'ebay', overridePct = null) {
  const p = FEES.platforms[platform] || FEES.platforms.ebay;
  const orderFee = p.orderFee(price);
  if (overridePct != null && Number.isFinite(+overridePct)) {
    const r = +overridePct > 1 ? +overridePct / 100 : +overridePct;
    return { fee: price * r, orderFee, pct: r };
  }
  const tiers = p.tiers[category] || p.tiers.all || p.tiers.other;
  let fee = 0, prev = 0;
  for (const [upTo, rate] of tiers) {
    if (price <= prev) break;
    fee += (Math.min(price, upTo) - prev) * rate;
    prev = upTo;
  }
  return { fee, orderFee, pct: price > 0 ? fee / price : tiers[0][1] };
}

/** Appraisal + assumptions -> Deal.
 * basis = low + (mid-low)*conf; net = basis*(1-fee) - shipping - orderFee; max_pay = net/(1+roi); open_with = .75*max_pay
 * CANT_TELL if conf<.40 or mid null; PASS if any check fails; ask null -> verdict null;
 * BUY if ask <= .8*max_pay && conf >= .60 && original_pct >= 70; NEGOTIATE if ask <= 1.4*max_pay; else PASS. */
export function computeDeal(a, assumptions = {}) {
  const s = { ...DEAL_DEFAULTS, ...(assumptions || {}) };
  const shipping = Number.isFinite(+s.shipping) ? +s.shipping : 8;
  const roi = Number.isFinite(+s.roi) ? (+s.roi > 5 ? +s.roi / 100 : +s.roi) : 0.5;
  const reasons = [];
  const ask = a?.ask == null || a.ask === '' || !Number.isFinite(+a.ask) ? null : +a.ask;
  const conf = a?.confidence_pct == null ? null : +a.confidence_pct / 100;
  const mid = a?.value_mid ?? null;
  const low = a?.value_low ?? mid;
  const orig = a?.original_pct ?? null;
  const failed = (a?.checks || []).find((c) => c.status === 'fail');

  const out = {
    verdict: null, basis: null, net: null, max_pay: null, open_with: null,
    profit: null, roi: null, fee_pct: null, shipping, target_roi: roi,
    platform: s.platform, reasons, hint: null, ask,
  };

  if (mid == null || conf == null || conf < 0.4) {
    out.verdict = 'CANT_TELL';
    reasons.push(mid == null ? 'No resale price found' : 'Confidence below 40 %');
    out.hint = a?.photos_to_add?.[0] || null;
    if (mid == null) return out;
  }

  const c = conf == null ? 0 : conf;
  const basis = low + (mid - low) * c;
  const { fee, orderFee, pct } = feeFor(basis, a?.category, s.platform, s.fee_pct);
  const net = basis - fee - shipping - orderFee;
  const maxPay = Math.max(0, net / (1 + roi));
  out.basis = DL_ROUND(basis);
  out.fee_pct = DL_ROUND(pct * 100);
  out.net = DL_ROUND(net);
  out.max_pay = DL_ROUND(maxPay);
  out.open_with = DL_ROUND(maxPay * 0.75);
  if (ask != null) {
    out.profit = DL_ROUND(net - ask);
    out.roi = ask > 0 ? DL_ROUND((net - ask) / ask) : null;
  }
  if (out.verdict === 'CANT_TELL') return out;

  if (failed) {
    out.verdict = 'PASS';
    reasons.push('Originality red flag: ' + failed.label);
    out.hint = failed.note || null;
    return out;
  }
  if (ask == null) {
    out.verdict = null;
    reasons.push('Add the asking price for a verdict');
    out.hint = a?.negotiation_hint || null;
    return out;
  }
  if (ask <= 0.8 * maxPay && c >= 0.6 && orig != null && orig >= 70) {
    out.verdict = 'BUY';
    reasons.push('Asking is at most 80 % of what you can pay');
  } else if (ask <= 1.4 * maxPay) {
    out.verdict = 'NEGOTIATE';
    if (ask > 0.8 * maxPay) reasons.push('Asking is close to or above your max price');
    if (c < 0.6) reasons.push('Confidence under 60 %');
    if (orig == null || orig < 70) reasons.push('Originality under 70 %');
  } else {
    out.verdict = 'PASS';
    reasons.push("Asking is above what it's worth to flip");
  }
  out.hint = a?.negotiation_hint || null;
  return out;
}
