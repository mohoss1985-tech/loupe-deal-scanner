# R1: UX, competitors, market (Loupe v2)

Evidence key: [S] = read in a source, [I] = my inference or design heuristic (not sourced). Several sources are SEO blogs or listings; treat as indicative. Searches returned little on Vivino, WatchCharts, Underpriced and Flip AI, so those are not claimed.

## Sources
- Chrono24 scanner: https://www.watchgecko.com/blogs/magazine/the-new-chrono24-watch-scanner · https://usa.watchpro.com/?p=50467
- CoinSnap complaints: https://discussions.apple.com/thread/255531206 · https://techbullion.com/coinsnap-coin-identifier-app-reviews-pros-and-cons/ · https://justuseapp.com/en/app/6446815241/coin-snap-coin-identifier/reviews
- Watch Scanner & Identifier (pricing): https://apps.apple.com/app/id6740487688
- Resale scanners (Thrift Pal, ThriftCheck, Resell Scanner): https://apps.apple.com/us/app/id6761571641 · https://apps.apple.com/us/app/-/id6762850899 · https://apps.apple.com/us/app/-/id6760632045
- Numista / coin ID apps: https://pl.numista.com/forum/topic114707.html · https://apps.apple.com/app/id6754759980 (RareCoins AI)
- Google Lens UX: https://lens.google/howlensworks/ · https://www.gsmarena.com/google_lens_update_brings_new_design_and_dinning_mode_feature-news-37170.php · https://www.androidauthority.com/google-lens-new-ui-3576595/
- Yuka: https://www.scandit.com/resources/case-studies/yuka · https://yuka.io/en/app
- eBay fees: https://www.ebay.com/help/selling/fees-credits-invoices/selling-fees?id=4822
- Chrono24 fee: https://omegaforums.net/threads/new-chrono24-sales-fee-5.119097/ (forum, conflicting) · https://professionalwatches.com/selling-your-watch-on-chrono24/
- Catawiki fees: https://auction.catawiki.com/en/help/fees/what-is-the-buyer-protection-fee · https://auction.catawiki.com/en/help/seller-success-fee-vat/what-is-the-seller-success-fee
- Sourcing ratios: https://closo.co/blogs/inventory-liquidation/liquidation-sale-meaning-for-resellers (vendor blog)
- Name check: https://en.wikipedia.org/wiki/Loupe_(software) · https://apps.apple.com/us/app/photo-loupe/id488841080
- Gemini limits: https://ai.google.dev/gemini-api/docs/rate-limits

## Findings

### 1. Competitors
| Product | Flow | Result shown | Money | Complaints |
|---|---|---|---|---|
| Chrono24 Watch Scanner | Camera or upload, one photo, in-app [S] | Reference no., case material, production years, pre-owned and mint value, listing links, add-to-collection and price tracking [S]. No confidence figure [S] | Free inside marketplace app (lead gen) [I] | Trained on 1M images / 15,000 watches; fails on less popular and vintage watches and odd angles [S]. This is the exact flea-market case |
| Watch Scanner & Identifier (indie) | Camera or gallery | Brand, model, year, movement, value, price history | $3.99/wk or $22.99/yr [S] | n/a (83 ratings) |
| CoinSnap | Camera, one coin | Identification and value; claims 99% on 300k+ types (unverified) [S] | ~$5-10/mo or $30-40/yr, 7-day trial [S] | Trial charged before cancel is possible; missed a clear 1990 dime; weak outside mainstream coins; "nickel-and-dimed" paywall [S] |
| Numista (web image search) | Upload, returns candidate list from catalogue | Matches without year; quality-sensitive [S forum] | Free catalogue | Ambiguous results; no price verdict |
| Coin and note apps (Coinoscope, RareCoins AI, etc.) | Camera + catalogue (Numista) | ID and catalogue data | Mostly subscriptions | Same accuracy and paywall pattern |
| Thrift / resale scanners (Thrift Pal, ThriftCheck, Resell Scanner) | Camera, then comps | ThriftCheck gives buy-or-skip against thrift price [S]; Resell Scanner gives a range | Freemium: 3 free scans per week then Pro [S] | Disclaimers only; new listings have too few ratings to judge |
| Google Lens | Camera first, swipeable modes (auto, translate, text, shopping, dining) [S] | Ranked candidates; shopping shows price across retailers, reviews [S] | Free | Generic, no flip logic |

Time to result: nobody publishes a figure; Chrono24 says "instantly" [S]. Yuka is "about a second" per a third-party blog [S weak]. For a vision-LLM engine, 5-15 s is realistic [I], so the UI must stream stages.

**Gap Loupe can own** [I]: no competitor combines (a) the seller's asking price, (b) fees-adjusted margin, and (c) a BUY/NEGOTIATE/PASS verdict with a maximum price, across watches and coins and notes. Scanners answer "what is it / what is it worth", not "what should I pay". Their paywall-before-value and trial-trap pattern is the main review complaint, so free first scan and a bring-your-own-key model is a differentiator.

### 2. Camera-first scan UX patterns
Sourced: Lens opens straight into a viewfinder with mode chips and a results panel that appears below the capture, plus a chip to zoom back out and re-search [S]. It ranks several candidates rather than one [S]. Yuka shows a 0-100 score with a colour band (red bad 0-24 up to green) and offers alternatives on low scores [S]. Both put one glanceable score first and detail one tap behind it.

Specs below are design heuristics [I], aligned with ui-ux-pro-max rules (44px targets, 8px spacing, never 0 ms state changes, reduced-motion respected):
- **Viewfinder:** full-bleed `<video>` (`facingMode: environment`, ideal 1920x1080); top pill 44px high (mode + status); bottom dock safe-area padded, shutter 72px circle, 44px secondary buttons (gallery, flash, mode).
- **Reticle:** 4 corner brackets, 2px stroke, 24px arms, inset ~12% from edges, a 1.2 s breathing pulse (scale 1 to 1.03). Brackets snap to the detected item box when known. Tap-to-scan anywhere plus the shutter.
- **Haptics:** `navigator.vibrate(10)` on shutter, `[8,40,8]` on verdict; wrap in feature test (iOS Safari lacks it, so pair with a visual flash and a 120 ms shutter "blink").
- **Streaming stages:** chip text swaps every stage ("Looking closely…", "Checking originality…", "Estimating condition…", "Pricing…") with 200 ms fade. Each stage fills one HUD row with 250 ms ease-out slide, rows never reflow (reserve height, CLS 0).
- **Bottom sheet:** collapsed peek 30% of the viewport height shows verdict only; drag or tap to ~85% for details. Snap points 30/60/85%, spring 300 ms. Camera stays alive behind it for the tray flow.
- **Verdict first:** the card's first element is the verdict pill (min 56px high, text 20-24px, 700 weight), then two glanceable numbers ("Pay up to $60", "Resale $200-240") at 28px+. Everything else collapsed.
- **Colour is never the only signal:** verdict has an icon plus word (contrast 4.5:1), matching Yuka's colour bands.
- **Fallbacks:** permission denied, no camera on desktop, or insecure origin shows the upload / demo path inline, not an error page.

### 3. Deal verdict UX for resellers
Fees (current, from sources): eBay Watches 15% up to $1,000, 6.5% of $1,000-7,500, 3% above $7,500; Coins and Paper Money 13.25% up to $7,500 then 2.35%; per-order fee $0.30 (order <= $10) or $0.40 [S]. Chrono24 seller commission is reported about 6.5% (a forum thread mentions 5% variants; sources conflict, so make it editable) [S weak]. Catawiki: seller 12.5% plus a fixed amount, buyer 9% + EUR 3 (buyer fee does not affect seller payout) [S]. Shipping and insurance are not covered by these.

Rule of thumb: only vendor-blog support exists for a landed cost of at most 30% of resale (15-25% for high-volume sellers) [S weak]. Antique and watch flippers commonly aim for "buy at a third or less" [I, unverified]; use ~33% as the default, adjustable.

Proposed maths [I]:
- `net = resale_mid x (1 - platform_fee) - shipping(8) - fixed_fee`
- `max_pay = min(resale_low_conf_adjusted x 0.40, net - target_profit)`, with a default target ROI 50% (ie. `max_pay = net / 1.5`).
- Resale basis uses the **low-to-mid** of the range, weighted by confidence: `basis = low + (mid - low) x confidence`.
- Verdict: **BUY** if asking <= 0.8 x max_pay and confidence >= 60%; **NEGOTIATE** if asking <= 1.4 x max_pay (hint: "Offer {0.75 x max_pay}, walk at {max_pay}"); **PASS** otherwise or if authenticity is flagged or confidence < 40% (verdict "CAN'T TELL, ask the seller / photograph the movement" is a fourth soft state, shown as NEGOTIATE with a grey badge).
- Show: verdict pill, **Pay up to**, **Open with** (first offer), expected profit and ROI, one negotiation line from evidence ("Dial refinished, mention it, aged lume is original").
- Always show the margin maths on one expandable row (fee %, shipping, target ROI) so the user can edit platform and ROI.

### 4. Market and positioning
**Name risk:** no App Store app named exactly "Loupe" for this niche surfaced, but "Loupe" is occupied: GNOME's default image viewer (since GNOME 45), Photo Loupe (iOS, magnifier), and "loupe" is a generic Lightroom/jeweller's term [S]. I did not check trademark registers. Risk is low for a free portfolio project, but medium for a store launch; SEO collision is high. Mitigation: keep "Loupe" with a descriptor, e.g. "Loupe: flea market deal scanner".

**One-line positioning:** "Point your camera at a flea-market table and know in seconds what to pay for each watch, coin or banknote."

**AI PM framing** (ai-for-pm-course: Phase 0 first, state AI level L2 to aim L3, be transparent, user can edit, feedback loops, PLG check):
- **Problem:** flea-market buyers cannot judge originality, condition and resale at the stall; existing scanners say what an item is, not what to pay, and hide value behind paywalls (CoinSnap complaints).
- **Discovery:** Astra demo virality (tray scan, 25%-97% originality bar, BUY button); competitive gaps above (vintage failures at Chrono24, no price verdict anywhere).
- **Decisions:** camera-first not upload; verdict-first card; stream stages for perceived speed; confidence and uncertainty shown; editable fee assumptions; bring-your-own-key and a demo mode so no paywall; estimates are not appraisals.
- **AI level:** L2 (assistive: suggests verdict, user decides) moving to L3 (tray mode prioritises items). No autonomous action.
- **Metrics:** north star "scans that end in a verdict acted on" (saved to collection or marked bought); time-to-first-useful-stage < 3 s, time-to-verdict < 15 s; verdict agreement vs a later sold-comps check; % scans with asking price entered; thumbs up/down on verdict; D7 return. PLG: free demo is the aha, sharable verdict image is the virality hook, collection is stickiness, optional upgrade is hosted engine without own key [I].
- **AI principles:** show confidence and sources, label estimates, no key committed, local storage only, bias note (data skews to popular brands: Chrono24 and CoinSnap both fail on niche).

## Decisions for Loupe v2
1. **Open on the camera.** First screen is the live viewfinder with tap-to-scan, shutter 72px, gallery upload and "Try demo" as visible secondary actions; fallback inline when permission is denied or no camera exists.
2. **One asking-price field in the dock** (numeric, currency from v1 select, 44px high); optional but prompts "Add price for a verdict" after the identify stage. Verdict needs it.
3. **Verdict-first bottom sheet** with snap points 30/60/85%: peek shows verdict pill (56px), Pay up to, Resale range; detail below in this order: Identify, Originality, Condition, Resale, Where to sell, Sources, Photos to add (keeps all v1 fields).
4. **Four-state verdict: BUY / NEGOTIATE / PASS / CAN'T TELL**, each with icon + word + colour. Thresholds: BUY asking <= 0.8 x max_pay and confidence >= 60; NEGOTIATE <= 1.4 x max_pay; PASS above, or authenticity red flag, or confidence < 40 triggers CAN'T TELL with a photo-to-add request.
5. **Margin engine in plain JS** (`deal.js`): fee table for eBay watch/coin tiers, Chrono24 6.5% (editable), Catawiki 12.5%, flat shipping default 8, default target ROI 50%, `max_pay = net / (1 + ROI)`, `open_with = 0.75 x max_pay`. Expose "Assumptions" row so users change platform and ROI. Fee data is a dated constant with a "check fees" note.
6. **Confidence-weighted resale basis** (`low + (mid-low) x confidence`) so low-confidence items never produce an optimistic max price; show the confidence figure beside every number.
7. **Stream stages** identify, originality, condition, resale, verdict; the status chip text changes per stage; HUD rows slide in at 250 ms with reserved height; first useful stage (name + era) target < 3 s; ask the engine for stage-ordered JSON so rows can fill early.
8. **Originality checklist pinned to the photo** using normalised bounding boxes from the model ([x,y,w,h] in 0-1000 like Gemini), 2px outlines and 24px numbered markers with tick or warn; the list below uses the same numbers; fall back to list-only if boxes are missing.
9. **Tray mode:** one photo, tags (numbered 28px chips) on each item, the highest margin item flagged "CHECK THIS ONE"; tapping a tag focuses it into the single-item sheet; header pill "Market scan · N items / M matches".
10. **Haptics and feedback:** vibrate on shutter and verdict where supported, plus a visual shutter blink; respect `prefers-reduced-motion` (swap slides for fades).
11. **Trust and honesty UX:** "Estimate, not an appraisal" under every verdict; show the sources list; "Report wrong ID" button feeding a local feedback log (L2 feedback loop); never show a price without a range.
12. **No paywall, no trial trap:** demo mode with scripted results works with no key; Pages build asks for a user Gemini key stored in localStorage; document the free-tier rate limit ("a few requests per minute, varies") and handle 429 with a friendly retry, since limits are not clearly published.
13. **Naming:** keep Loupe, title it "Loupe: flea-market deal scanner" in the README and Pages `<title>`; add a note that GNOME Loupe and Photo Loupe are unrelated.
14. **Metrics in README and instrumented locally (no tracking):** time to first stage, time to verdict, verdict distribution, % scans with price entered; show a small "Session stats" line in settings for the PM story.
15. **README "Why it was built" and PM section:** use the problem, discovery, decisions, metrics structure above with AI level L2 to L3 stated, in third person and anonymous.
