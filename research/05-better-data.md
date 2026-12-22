# 05 · Better data for watches and coins (v2.6.0)

Checked 2026-12-22. Every page below was opened, unless it is marked "not read".

## Sources

| Source | Used for | Terms |
|---|---|---|
| Numista API v3 | Coin facts, issues, prices by grade | Key, 2,000 calls a month (from research/03). The terms page refuses automated reading (403): not read |
| gold-api.com `/price/XAG`, `/XAU`, `/XPT` | Spot price in USD per troy ounce | Free, no key; terms opened: use in web apps allowed, no abuse, no guarantee |
| frankfurter.dev | ECB exchange rates | Already used since v2.4 |
| Tavily search | Web results for watches | Free plan, 1,000 searches a month |
| Wikipedia (en, de, fr) | Makers, dates, ETA and Vostok movement tables | CC BY-SA 4.0. Facts in own words, page linked |
| Caliber Corner | Movement data | robots.txt allows article pages. Facts only, page linked. Partly gathered by collectors |
| Omega vintage pages, Longines, Plus9Time, Watchophilia, Wikibooks, Chronomaddox | References and dating rules | Cited, facts only, no table copied |
| ranfft.org (movement archive) | Not used | Blocks automated reading |
| Chrono24, eBay, Catawiki | Never fetched | Only the text Tavily returns is read |

## Findings

### Audit of v2.5.0, biggest gap first

1. **Watch prices mixed other watches.** Seiko 5 with caliber 7009: 37 "prices", €138/171/209, among them modern SNK385 and SNKL23 watches, shipping costs, coupons and Brazilian instalments. The search only said "Seiko 5 Automatic"; caliber and era were dropped.
2. **"Sold" was not checked.** Omega Seamaster 165.002: two "sold" results, €564/646/728, with the watch's own year (1965) as sale date, and a link to another Seamaster. The two prices were real and separate auction lots listed on one page, but two lots are too few for a range.
3. **A real watch came back empty.** The reader names a watch "Ruhla Eurochron watch, Germany". The country went into the search.
4. **Nothing was said about the watch itself**: no movement data, dating help or known problems.
5. **Silver and gold coins had no metal value.** On 2026-12-22 the silver in a 5 Francs 1960 was worth €12.53, more than its VF catalogue price of €11.96.
6. **The mint letter was ignored.** 5 Deutsche Mark 1951 exists from D, F, G and J. The app always showed D and its mintage.
7. **Weight, diameter and end of legal tender** came from Numista but were not shown.
8. **"Checked" was the time of the scan**, also when the answer was a day old.
9. **No monthly counter**: when a free allowance ran out, scans would fail with a general error.

### What the search text looks like

- A listing page (one Chrono24 offer, one shop product) has one price that counts. Others on it are shipping, old prices or similar items.
- A category page has many items. The words between two prices belong to the second one, so each item can be checked on its own words.
- eBay glues bids to prices: "EUR 87,810 Gebote" is €87.81 with 0 bids.
- EveryWatch lists auction results with house and date. That is the best free source of dated sales found.
- A forum "sold" thread can be ten years old and carries no date.

### Spot price cross-check

gold-api.com gave gold at €108.26 per gram; the Polish central bank's price for the same day was €109.6 (about 1 % apart).

## Decisions for Loupe

1. Search with brand, model, reference, caliber and era. The `/market` cache key carries them too.
2. A price counts only if its own text names the watch: reference if known, else caliber, else brand and model. A maker alone is not searched; the app asks for a photo of the case back.
3. Fixed rules read the prices, not a model. Same text, same answer, and no Gemini quota spent.
4. One price per listing or lot. Shipping, discounts, old prices, instalments, estimates, open bids, parts, clocks, copies and forum posts are rejected and counted by reason.
5. A range needs 3 dated sales of the last 5 years, or 5 asking prices. The two are never mixed. Below that, the listings are shown one by one with no range and no verdict.
6. Prices under 0.4 or over 2.5 times the median are dropped. If the middle half still spreads more than 3 times, no range.
7. A date is shown only if it is a full sale date. Undated sales are shown, never counted.
8. Metal value = weight × fineness (Numista) × spot price, shown as a floor with its sum, source and day. No value for plated, clad or bimetallic coins, or when the fineness is not given.
9. The mint letter picks the issue. If it was not read, the app lists the mints, prices the most common one and says so.
10. Monthly counters in KV. Tavily stops at 950 searches, and at 60 a day; Numista stops at 1,900 calls. Cached answers go on working, and the message gives the date of the next start.
11. Watch facts live in `src/lib/watchref.js`. Each line has a source page. No page, no line. No prices in that file.
12. If the era read from the photo clashes with a known date, the app says so.
