// lib/watchref.js (v2.6). What is known about watch makers and movements common on European flea markets.
// Rules of this file: every fact carries the page it was read on (WATCH_SOURCES), opened on the `checked` day.
// Facts are written in our own words; no text or pictures are copied. No prices here, ever. A fact that could not be
// opened and read was left out. Movement data from Caliber Corner is partly gathered by collectors: years are "about".
// To add an entry: open the page, write the fact, add the source id, run tools/check.mjs.

export const WATCH_REF_CHECKED = '2026-12-22';
const wrWiki = (lang, page, title) => ({ name: `Wikipedia (${lang}): ${title}`, url: `https://${lang}.wikipedia.org/wiki/${page}`, licence: 'CC BY-SA 4.0' });
const wrCC = (slug) => `https://calibercorner.com/${slug}/`;

export const WATCH_SOURCES = {
  seiko: wrWiki('en', 'Seiko', 'Seiko'), omega: wrWiki('en', 'Omega_SA', 'Omega SA'), speedmaster: wrWiki('en', 'Omega_Speedmaster', 'Omega Speedmaster'),
  seamaster: wrWiki('en', 'Omega_Seamaster', 'Omega Seamaster'), longines: wrWiki('en', 'Longines', 'Longines'), tissot: wrWiki('en', 'Tissot', 'Tissot'),
  zenith: wrWiki('en', 'Zenith_(watchmaker)', 'Zenith'), ruhla: wrWiki('de', 'Uhrenwerke_Ruhla', 'Uhrenwerke Ruhla'), junghans: wrWiki('en', 'Junghans', 'Junghans'),
  kienzle: wrWiki('de', 'Kienzle_Uhren', 'Kienzle Uhren'), lip: wrWiki('fr', 'Lip', 'Lip'), yema: wrWiki('fr', 'Yema', 'Yema'), yemaEn: wrWiki('en', 'Yema_(watch)', 'Yema'),
  jaz: wrWiki('fr', 'Jaz_(entreprise)', 'Jaz'), timex: wrWiki('en', 'Timex_Group_USA', 'Timex Group USA'), bulova: wrWiki('en', 'Bulova', 'Bulova'),
  vostok: wrWiki('en', 'Vostok_(watches)', 'Vostok'), poljot: wrWiki('en', 'Poljot', 'Poljot'), raketa: wrWiki('en', 'Raketa', 'Raketa'),
  slava: wrWiki('en', 'Slava_watches', 'Slava watches'), pobeda: wrWiki('en', 'Pobeda_(watch)', 'Pobeda'), luch: wrWiki('en', 'Luch_(watch)', 'Luch'),
  citizen: wrWiki('en', 'Citizen_Watch', 'Citizen Watch'), hamilton: wrWiki('en', 'Hamilton_Watch_Company', 'Hamilton Watch Company'), heuer: wrWiki('en', 'TAG_Heuer', 'TAG Heuer'),
  rado: wrWiki('en', 'Rado_(watchmaker)', 'Rado'), mido: wrWiki('en', 'Mido_(watch)', 'Mido'), oris: wrWiki('en', 'Oris', 'Oris'), movado: wrWiki('en', 'Movado', 'Movado'),
  eterna: wrWiki('en', 'Eterna', 'Eterna'), swatch: wrWiki('en', 'Swatch', 'Swatch'), certina: wrWiki('en', 'Certina', 'Certina'), doxa: wrWiki('en', 'Doxa_S.A.', 'Doxa'),
  universal: wrWiki('en', 'Universal_Genève', 'Universal Genève'), eta: wrWiki('en', 'List_of_ETA_Movements', 'List of ETA movements'), etaSa: wrWiki('en', 'ETA_SA', 'ETA SA'),
  plus9: { name: 'Plus9Time: Seiko case back information', url: 'https://www.plus9time.com/seiko-case-back-information', licence: 'cited, facts only' },
  timexCodes: { name: 'Wikibooks: Timex date codes', url: 'https://en.wikibooks.org/wiki/Budget_Watch_Collecting/Timex_date_codes', licence: 'CC BY-SA' },
  bulovaCodes: { name: 'Watchophilia: Bulova date codes', url: 'https://www.watchophilia.com/general-information/bulova-date-codes', licence: 'cited, facts only' },
  longinesArchive: { name: 'Longines: History of my watch', url: 'https://www.longines.com/en-gb/customer-service/history-of-my-watch', licence: 'cited, facts only' },
  omegaSerials: { name: 'Chronomaddox: Omega serial numbers', url: 'https://www.chronomaddox.com/omega_serial_numbers.html', licence: 'cited; the table itself is not copied' },
  omega165: { name: 'Omega: Seamaster ST 165.0002', url: 'https://www.omegawatches.com/watch-omega-seamaster-omega-st-165-0002', licence: 'cited, facts only' },
  omega166: { name: 'Omega: Seamaster ST 166.0002', url: 'https://www.omegawatches.com/watch-omega-seamaster-omega-st-166-0002', licence: 'cited, facts only' },
  omega135: { name: 'Omega: Genève ST 135.0070', url: 'https://www.omegawatches.com/watch-omega-geneve-omega-st-135-0070', licence: 'cited, facts only' },
};

/** Makers. facts = history, date = how to date the watch, flags = what to look out for. Each line: [text, source id]. */
export const WATCH_BRANDS = [
  { id: 'seiko', brand: 'Seiko', country: 'Japan',
    facts: [['The Seiko 5 line began with the Sportsmatic 5 in 1963. The 5 stands for five features, among them the recessed crown at 4 o\'clock.', 'seiko']],
    date: [['Case back serial number: the first digit is the last digit of the year; the second sign is the month (1 to 9, then 0 or O for October, N, D). The decade comes from the model.', 'plus9']],
    flags: [['The case back number is caliber, dash, case (like 7009-3130). The first four digits should match the number on the movement.', 'plus9']],
    lines: [[/\bseiko 5\b|\bsportsmatic 5\b/i, 'Seiko 5', 1963, 'seiko']] },
  { id: 'omega', brand: 'Omega', country: 'Switzerland',
    facts: [['Founded in 1848; the company took the name Omega in 1903.', 'omega'], ['The Seamaster line was introduced in 1948.', 'seamaster']],
    date: [['The movement serial number gives the year to within about 1 to 2 years, using collector tables. Omega\'s own archive is more exact.', 'omegaSerials']],
    flags: [['Speedmaster: the caliber 321 was replaced by the 861 in 1968/69. A later watch with a 321, or an earlier one with an 861, needs an explanation.', 'speedmaster', /speedmaster/i]],
    lines: [[/\bseamaster\b/i, 'Seamaster', 1948, 'seamaster']] },
  { id: 'longines', brand: 'Longines', country: 'Switzerland', facts: [['Founded in Saint-Imier in 1832.', 'longines']],
    date: [['Longines keeps records by serial number and sells an archive extract for watches over 10 years old. The extract does not certify that the watch is authentic.', 'longinesArchive']] },
  { id: 'tissot', brand: 'Tissot', country: 'Switzerland', facts: [['Founded in Le Locle in 1853; joined with Omega in the SSIH group in 1930.', 'tissot'], ['Tissot made a plastic watch in 1971 (Idea 2001) and a stone one in 1985 (RockWatch).', 'tissot']],
    flags: [['PRX: the first one came out in 1978 and was dropped in the 1980s, so a PRX is either from then or a modern reissue.', 'tissot', /\bprx\b/i]], lines: [[/\bprx\b/i, 'PRX', 1978, 'tissot']] },
  { id: 'zenith', brand: 'Zenith', country: 'Switzerland', facts: [['The El Primero automatic chronograph was shown on 10 January 1969.', 'zenith'], ['Under Zenith Radio Company (from 1972) mechanical movements were stopped in favour of quartz.', 'zenith']],
    lines: [[/\bel primero\b/i, 'El Primero', 1969, 'zenith']] },
  { id: 'ruhla', brand: 'Ruhla', aliases: ['UMF', 'UMF Ruhla', 'Eurochron', 'Uhrenwerke Ruhla', 'Thiel'], country: 'Germany (GDR)',
    facts: [['Made in Thuringia. Watches with the caliber 24 were sold more than 100 million times between 1963 and 1991, so most are common.', 'ruhla']],
    date: [['Dial name: UMF belongs to the state firm formed in 1952; "ruhla" is the sign of the combine formed on 1 March 1967.', 'ruhla']] },
  { id: 'junghans', brand: 'Junghans', country: 'Germany', facts: [['Founded in Schramberg in 1861.', 'junghans'], ['The first wristwatch by the designer Max Bill came out in 1961.', 'junghans'], ['The Mega 1 of 1990 was the first radio-controlled wristwatch.', 'junghans']],
    lines: [[/\bmax bill\b/i, 'Max Bill', 1961, 'junghans'], [/\bmega\b/i, 'Mega', 1990, 'junghans']] },
  { id: 'kienzle', brand: 'Kienzle', country: 'Germany', facts: [['Founded in Schwenningen in 1822. The hard-wearing "Strapazier" wristwatch came out in 1931, the "Volksautomatik" movement in 1956.', 'kienzle']],
    lines: [[/\bvolksautomatik\b/i, 'Volksautomatik', 1956, 'kienzle']] },
  { id: 'lip', brand: 'Lip', country: 'France', facts: [['From Besançon. The T18 movement dates from 1933; the electric "Electronic" watch was made in series from 1958; the first French quartz watches followed in 1973.', 'lip']],
    flags: [['The original firm was liquidated in 1977. The name was sold and revived several times, and older models were reissued: check which period the watch is from.', 'lip']],
    lines: [[/\belectronic\b/i, 'Electronic', 1958, 'lip']] },
  { id: 'yema', brand: 'Yema', country: 'France', facts: [['Founded in Besançon in 1948.', 'yema'], ['The Superman diving watch was launched in 1963.', 'yemaEn']],
    flags: [['The brand has belonged to Montres Ambre since 2009 and still makes a Superman: old and new share the name.', 'yema', /superman/i]], lines: [[/\bsuperman\b/i, 'Superman', 1963, 'yemaEn']] },
  { id: 'jaz', brand: 'Jaz', country: 'France', facts: [['Founded in Paris in 1919 and best known for alarm clocks (the first one in 1921); it also made watches.', 'jaz']] },
  { id: 'timex', brand: 'Timex', country: 'United States', facts: [['The Timex brand was launched in 1950.', 'timex']],
    date: [['About 1963 to 1993: tiny digits at the bottom of the dial. The last two are the year; the ones before are the movement number.', 'timexCodes']] },
  { id: 'bulova', brand: 'Bulova', country: 'United States', facts: [['Founded in New York in 1875; owned by Citizen since the end of 2007.', 'bulova'], ['The Accutron, on sale since October 1960, uses a 360 Hz tuning fork: a working one hums.', 'bulova', /accutron/i]],
    date: [['Letter plus digit on the case back or movement: L is the 1950s, M the 1960s, N the 1970s, P the 1980s, T the 1990s. M4 is 1964.', 'bulovaCodes']], lines: [[/\baccutron\b/i, 'Accutron', 1960, 'bulova']] },
  { id: 'vostok', brand: 'Vostok', aliases: ['Wostok', 'Boctok', 'Восток'], country: 'Russia (USSR)',
    facts: [['Komandirskie watches date from 1965, the Amfibia diving watch from 1967. All models carry the name Vostok since 1969.', 'vostok']],
    flags: [['Many fake Vostok watches were made by third parties in Western Europe and the US. Compare the movement number with the calibers on the linked page.', 'vostok']],
    lines: [[/\bkomandirsk/i, 'Komandirskie', 1965, 'vostok'], [/\bam(ph|f)ibi/i, 'Amfibia', 1967, 'vostok']] },
  { id: 'poljot', brand: 'Poljot', aliases: ['Poliot', 'Полёт', 'Полет'], country: 'Russia (USSR)', facts: [['Brand of the First Moscow Watch Factory (founded in 1930), used since 1964.', 'poljot']], lines: [[/\bpoljot\b/i, 'Poljot name', 1964, 'poljot']] },
  { id: 'raketa', brand: 'Raketa', aliases: ['Ракета'], country: 'Russia (USSR)', facts: [['Made since 1961 by the Petrodvorets factory in Saint Petersburg.', 'raketa']], lines: [[/\braketa\b/i, 'Raketa name', 1961, 'raketa']] },
  { id: 'slava', brand: 'Slava', aliases: ['Слава'], country: 'Russia (USSR)', facts: [['Everyday watches from the Second Moscow Watch Factory; the Slava name appeared in the 1950s.', 'slava']] },
  { id: 'pobeda', brand: 'Pobeda', aliases: ['Победа'], country: 'Russia (USSR)', facts: [['The first public model came out in March 1946, with a simple 15-jewel movement based on a French Lip design. Several Soviet factories made it.', 'pobeda']], lines: [[/\bpobeda\b/i, 'Pobeda name', 1946, 'pobeda']] },
  { id: 'luch', brand: 'Luch', aliases: ['Луч'], country: 'Belarus (USSR)', facts: [['Made by the Minsk watch plant, which was founded in 1953 and has made watches since 1955.', 'luch']] },
  { id: 'citizen', brand: 'Citizen', country: 'Japan', facts: [['The company began as a research institute in 1918 and has been called Citizen since 1930. Its Miyota branch makes movements for many other brands.', 'citizen']] },
  { id: 'hamilton', brand: 'Hamilton', country: 'United States, later Switzerland', facts: [['Founded in 1892. The Electric 500 of 1957 was the first electric watch.', 'hamilton']],
    date: [['American production ended in 1969; later watches were made in Switzerland.', 'hamilton']] },
  { id: 'heuer', brand: 'Heuer', aliases: ['TAG Heuer'], country: 'Switzerland', facts: [['Founded in 1860. The Autavia wristwatch dates from 1962, the Carrera from 1963.', 'heuer']],
    date: [['The name TAG Heuer exists only since 1985; before that the dial says Heuer.', 'heuer']], lines: [[/\btag heuer\b/i, 'TAG Heuer name', 1985, 'heuer'], [/\bcarrera\b/i, 'Carrera', 1963, 'heuer']] },
  { id: 'rado', brand: 'Rado', country: 'Switzerland', facts: [['Watches carry the name Rado since 1954. The DiaStar of 1962 has a scratch-resistant hardmetal case and a sapphire crystal.', 'rado']], lines: [[/\bdiastar\b/i, 'DiaStar', 1962, 'rado']] },
  { id: 'mido', brand: 'Mido', country: 'Switzerland', facts: [['Founded in 1918. The Multifort of 1934 was its first automatic.', 'mido']], lines: [[/\bmultifort\b/i, 'Multifort', 1934, 'mido']] },
  { id: 'oris', brand: 'Oris', country: 'Switzerland', facts: [['Founded in Hölstein in 1904. Older Oris watches used the simpler pin-lever movements.', 'oris']] },
  { id: 'movado', brand: 'Movado', country: 'Switzerland', facts: [['Founded in La Chaux-de-Fonds in 1881; bought by a US group in 1983. Known for the Museum dial with a single dot at 12.', 'movado']] },
  { id: 'eterna', brand: 'Eterna', country: 'Switzerland', facts: [['Founded in Grenchen in 1856. The logo with five balls dates from 1948.', 'eterna']] },
  { id: 'swatch', brand: 'Swatch', country: 'Switzerland', facts: [['The first twelve models were presented in Zurich on 1 March 1983.', 'swatch']], lines: [[/\bswatch\b/i, 'Swatch', 1983, 'swatch']] },
  { id: 'certina', brand: 'Certina', country: 'Switzerland', facts: [['Founded in Grenchen in 1888. DS (Double Security, from 1959) means the movement is suspended inside a reinforced case.', 'certina']], lines: [[/\bds\b/i, 'DS', 1959, 'certina']] },
  { id: 'doxa', brand: 'Doxa', country: 'Switzerland', facts: [['Founded in Le Locle in 1889. The SUB 300 diving watch came out in 1967.', 'doxa']], lines: [[/\bsub ?300/i, 'SUB 300', 1967, 'doxa']] },
  { id: 'universal', brand: 'Universal Genève', aliases: ['Universal Geneve', 'Universal'], country: 'Switzerland', facts: [['Founded in 1894. The Polerouter was designed by Gérald Genta: from 1954 with the caliber 138SS, then with the microrotor caliber 215, until late 1969.', 'universal']], lines: [[/\bpol[ae]router\b/i, 'Polerouter', 1954, 'universal']] },
];

/* Movements. [maker, caliber, winding, jewels, beats per hour (Hz for quartz), reserve h, diameter mm, years or null, note, source]
   source: 'eta' / 'vostok' (tables on Wikipedia) or a Caliber Corner page. null = the page does not say. */
const WR_A = 'automatic', WR_M = 'hand-wound', WR_Q = 'quartz', WR_E = 'electronic';
export const WATCH_CALIBERS = [
  ['Seiko', '7009', WR_A, 17, 21600, 43, 27.4, [1977, 1996], 'Cannot be hand-wound.', wrCC('seiko-caliber-7009')],
  ['Seiko', '6309', WR_A, 17, 21600, 47, 27, [1980, 1989], 'Found in divers, Seiko 5 and dress watches.', wrCC('seiko-caliber-6309')],
  ['Seiko', '6119', WR_A, 21, null, 40, 27, [1967, 1976], 'Cannot be hand-wound.', wrCC('seiko-caliber-6119')],
  ['Seiko', '6106', WR_A, '17, 23 or 25', null, 45, 27, null, 'Cannot be hand-wound; the seconds hand stops for setting.', wrCC('seiko-caliber-6106c')],
  ['Seiko', '6138', WR_A, 21, null, null, 27, null, 'Chronograph with two counters and day-date.', wrCC('seiko-caliber-6138a')],
  ['Seiko', '6139', WR_A, 17, null, null, 27, [1969, 1978], 'Chronograph with one 30-minute counter at 6 o\'clock.', wrCC('seiko-caliber-6139b')],
  ['Seiko', '4006', WR_A, '17, 21 or 27', 19800, null, 31.2, null, '', wrCC('seiko-caliber-4006a')],
  ['Seiko', '5740', WR_M, 23, 36000, null, null, null, 'Fast-beat movement of the Lord Marvel.', wrCC('seiko-caliber-5740c')],
  ['Seiko', '7002', WR_A, 17, 21600, 43, 27, null, 'Diver movement; cannot be hand-wound.', wrCC('seiko-caliber-7002a')],
  ['Seiko', '7S26', WR_A, 21, null, 41, 27.4, [1996, null], 'Cannot be hand-wound and the seconds hand does not stop.', wrCC('seiko-caliber-7s26')],
  ['Seiko', '7548', WR_Q, 5, 32768, null, 27, null, '', wrCC('seiko-caliber-7548')],
  ['Seiko', '7A28', WR_Q, 15, 32768, null, 31.1, null, 'Quartz chronograph with three subdials.', wrCC('seiko-caliber-7a28')],
  ['Omega', '265', WR_M, 15, 18000, 40, 30, null, 'Small seconds at 6 o\'clock.', wrCC('omega-caliber-265')],
  ['Omega', '269', WR_M, 17, 18000, 42, null, null, '', wrCC('omega-caliber-269')],
  ['Omega', '551', WR_A, 24, 19800, null, null, null, '', wrCC('omega-caliber-551')],
  ['Omega', '552', WR_A, null, null, null, null, [1962, 1966], 'Years are those of the Seamaster 165.002 that Omega lists with it.', 'omega165'],
  ['Omega', '562', WR_A, 24, null, 50, 27.9, [1958, 1969], 'With date. Used in Seamaster 166.009 and 166.010.', wrCC('omega-caliber-562')],
  ['Omega', '565', WR_A, 24, null, 38, 27.9, [1966, null], 'With date.', wrCC('omega-caliber-565')],
  ['Omega', '601', WR_M, null, null, null, null, null, 'Listed by Omega in the Genève 135.070 of 1969.', 'omega135'],
  ['Omega', '1250', WR_E, 12, null, null, 29, null, 'Tuning-fork movement of the Electronic f300.', wrCC('omega-caliber-1250')],
  ['Longines', '280', WR_M, 17, 19800, 42, 26.5, [1960, 1969], '', wrCC('longines-caliber-280')],
  ['Longines', '30CH', WR_M, 17, null, null, 29.8, null, 'Chronograph with a 30-minute counter at 3 o\'clock.', wrCC('longines-caliber-30ch')],
  ['Tissot', '27', WR_M, 15, 18000, 43, 26.5, [1936, 1961], 'Made until 1949, variants until about 1961.', wrCC('tissot-caliber-27')],
  ['Tissot', '784-2', WR_A, 21, 18000, 45, 26, [1968, 1972], '', wrCC('tissot-caliber-784-2')],
  ['Tissot', '2481', WR_A, 21, 21600, 38, 26, null, '', wrCC('tissot-caliber-2481')],
  ['Zenith', '2552', WR_A, 23, 21600, 38, 25.6, [1970, 1979], '', wrCC('zenith-caliber-2552-pc')],
  ['Zenith', '2572', WR_A, 17, null, 40, 25.6, null, '', wrCC('zenith-caliber-2572pc')],
  ['Lip', 'R016', WR_M, 17, 21600, 34, null, null, '', wrCC('lip-caliber-r-016')],
  ['Citizen', '6501', WR_A, 21, null, 42, 23.3, null, '', wrCC('citizen-caliber-6501')],
  ['Citizen', '8200', WR_A, 21, 21600, 45, 26, null, 'Day and date at 3 o\'clock.', wrCC('citizen-caliber-8200')],
  ['Vostok', '2209', WR_M, 17, 18000, null, 22, null, 'In the first Amphibia models.', 'vostok'],
  ['Vostok', '2409', WR_M, 17, 19800, null, 24, null, 'No date.', 'vostok'],
  ['Vostok', '2414', WR_M, 17, 19800, null, 24, null, 'With date; the hand-wound Komandirskie.', 'vostok'],
  ['Vostok', '2416', WR_A, 31, 19800, null, 24, null, 'With date; Amphibia and Komandirskie.', 'vostok'],
  ['Vostok', '2431', WR_A, 31, 19800, null, 24, null, '24-hour dial with date.', 'vostok'],
  ['Poljot', '3133', WR_M, 23, 21600, 42, 31, [1970, null], 'Chronograph with date.', wrCC('poljot-caliber-p3133')],
  ['Poljot', '2616', WR_A, 30, 18000, 37, 26, null, '', wrCC('poljot-caliber-2616-1h')],
  ['Raketa', '2614', WR_M, 19, 18000, 40, 26, [1970, 1989], 'With date.', wrCC('raketa-caliber-2614')],
  ['Slava', '2427', WR_A, '26 or 27', 18800, 40, 24, null, '', wrCC('slava-caliber-2427')],
  ['Slava', '2356', WR_Q, 8, 32768, null, null, [1970, 2009], '', wrCC('slava-caliber-2356')],
  ['ETA', '2671', WR_A, 25, 28800, 38, 17.2, null, 'Small automatic, mostly in women\'s watches.', 'eta'],
  ['ETA', '7001', WR_M, 17, 21600, 42, 23.3, null, 'Very flat, small seconds.', 'eta'],
  ['ETA', '2801-2', WR_M, 17, 28800, 42, 25.6, null, '', 'eta'],
  ['ETA', '2824-2', WR_A, 25, 28800, 38, 25.6, null, 'Used by many brands.', 'eta'],
  ['ETA', '2836-2', WR_A, 25, 28800, 38, 25.6, null, '', 'eta'],
  ['ETA', '2892-A2', WR_A, 21, 28800, 42, 25.6, null, 'Flat automatic of the better grade.', 'eta'],
  ['ETA', '6497-1', WR_M, 17, 18000, 46, 36.6, null, 'Unitas pocket-watch movement, also used in large wristwatches.', 'eta'],
  ['ETA', '6498-1', WR_M, 17, 18000, 46, 36.6, null, 'Unitas pocket-watch movement, also used in large wristwatches.', 'eta'],
  ['ETA', '2390', WR_M, 17, null, 47, 23.3, null, '', wrCC('eta-caliber-2390')],
  ['ETA', '2789', WR_A, '17 or 25', 21600, 38, 25.6, null, 'Day and date.', wrCC('eta-caliber-2789')],
  ['Valjoux', '7750', WR_A, 25, 28800, 48, 30, null, 'Chronograph used by many brands.', 'eta'],
  ['Valjoux', '7734', WR_M, 17, 18000, null, 31, [null, 1974], 'Chronograph with date.', wrCC('valjoux-caliber-7734')],
  ['Venus', '178', WR_M, 17, null, 45, 31, null, 'Chronograph.', wrCC('venus-caliber-178')],
  ['Unitas', '6376', WR_M, 17, 21600, 47, 29, null, '', wrCC('unitas-caliber-6376')],
  ['Peseux', '320', WR_M, 17, 18000, 47, 23, null, 'Small seconds.', wrCC('peseux-caliber-320')],
  ['Peseux', '7040', WR_M, 17, 21600, 44, 23.3, [1967, 1982], '', wrCC('peseux-caliber-7040')],
  ['FHF', '96', WR_M, 17, null, 46, 25.6, [1960, 1969], '', wrCC('fabrique-dhorlogerie-de-fontainemelon-caliber-fhf-96')],
  ['AS', '1200', WR_M, 15, 18000, 45, 23.3, [1950, 1959], 'Small seconds; often sold under other names.', wrCC('a-schild-caliber-as-1200')],
  ['AS', '1580', WR_A, '17, 21 or 23', 18000, 41, 25.6, [1950, 1959], '', wrCC('a-schild-caliber-as-1580')],
  ['AS', '1700', WR_A, '17 to 30', 18000, 40, 25.6, null, '', wrCC('a-schild-caliber-as-1700')],
  ['ESA', '9154', WR_E, 13, 28800, null, 28, [1970, null], 'Electronic "Dynotron" movement.', wrCC('esa-caliber-9154')],
  ['Landeron', '4750', WR_E, 12, 18000, null, null, null, 'Electric movement, used by Enicar and Nivada among others.', wrCC('landeron-caliber-4750')],
].map(([maker, caliber, type, jewels, vph, reserve_h, diameter_mm, years, note, src]) => ({ maker, caliber, type, jewels, vph, reserve_h, diameter_mm, years, note, src }));

/** Omega references with a page in Omega's own vintage database. */
export const WATCH_REFS = [
  { maker: 'Omega', ref: '165.002', name: 'Seamaster', caliber: '552', years: [1962, 1966], text: 'Steel, 34.3 mm, water resistant to 30 m.', src: 'omega165' },
  { maker: 'Omega', ref: '166.002', name: 'Seamaster', caliber: '562 / 565', years: [1962, null], text: 'Steel, screw-down case back.', src: 'omega166' },
  { maker: 'Omega', ref: '135.070', name: 'Genève', caliber: '601', years: [1969, null], text: 'Steel, hand-wound, water resistant to 30 m.', src: 'omega135' },
];

const wrNorm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const wrHas = (hay, needle) => ` ${hay} `.includes(` ${wrNorm(needle)} `);
const wrCal = (x) => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const WR_MAKER_WORDS = { AS: ['as', 'a schild', 'schild'], ETA: ['eta', 'unitas'], ESA: ['esa', 'dynotron'], FHF: ['fhf', 'fontainemelon'], Valjoux: ['valjoux', 'eta'] };
export const wrSource = (id) => WATCH_SOURCES[id] || { name: 'Caliber Corner', url: id, licence: 'cited, facts only' };
export const wrYears = (y) => (!y ? '' : y[0] && y[1] ? (y[0] === y[1] ? `${y[0]}` : `about ${y[0]} to ${y[1]}`) : y[0] ? `from about ${y[0]}` : `until about ${y[1]}`);

/** {brand, model, name, ref, caliber, era} as read from the photo -> what is known, or null.
 *  A movement counts only if its maker is this brand, or if the photo names the movement maker ("ETA 2824-2"). */
export function watchReference(p = {}) {
  const brandTxt = wrNorm(p.brand), all = wrNorm([p.brand, p.model, p.name].join(' '));
  const names = (b) => [b.brand, ...(b.aliases || [])];
  const brand = WATCH_BRANDS.find((b) => names(b).some((n) => wrNorm(n) === brandTxt)) || WATCH_BRANDS.find((b) => names(b).some((n) => wrHas(brandTxt || all, n))) || null;
  const calTxt = wrNorm(p.caliber);
  // Seiko prints the caliber in the case back number: 7009-3130
  const fromRef = brand?.id === 'seiko' ? String(p.ref || '').trim().match(/^(\d[\dA-Z]\d\d)[A-Z]?-\d{3}/i)?.[1] || '' : '';
  const tokens = [...String(p.caliber || '').matchAll(/[A-Z]{0,2}\.?\d[A-Z\d.\-]*/gi)].map((m) => wrCal(m[0])).concat(wrCal(fromRef)).filter((t) => t.length >= 2);
  const same = (t, c) => { const k = wrCal(c); return t === k || (t.startsWith(k) && /^[A-Z]{1,2}$/.test(t.slice(k.length))); };
  const caliber = WATCH_CALIBERS.find((c) => tokens.some((t) => same(t, c.caliber) || same(t.replace(/^(AS|FE|R)(?=\d)/, ''), c.caliber))
    && ((brand && c.maker === brand.brand) || (WR_MAKER_WORDS[c.maker] || [wrNorm(c.maker)]).some((w) => wrHas(calTxt, w) || (c.maker === 'AS' && /^AS\d/.test(wrCal(p.caliber)))))) || null;
  const refKey = (r) => String(r || '').replace(/\D/g, '').replace(/^(\d{3})0(\d{3})$/, '$1$2');
  const reference = brand ? WATCH_REFS.find((r) => r.maker === brand.brand && refKey(p.ref).length === 6 && refKey(p.ref) === refKey(r.ref)) || null : null;
  if (!brand && !caliber) return null;
  const line = (x) => ({ text: x[0], src: wrSource(x[1]) });
  const fits = (x) => !x[2] || x[2].test(`${p.model || ''} ${p.name || ''}`);
  // Does the era read from the photo fit what is known? Only clear conflicts are reported.
  const ys = [...String(p.era || '').matchAll(/\b(1[89]\d\d|20\d\d)(s?)/g)].map((m) => [+m[1], m[2] ? +m[1] + 9 : +m[1]]);
  const era = ys.length ? [Math.min(...ys.map((y) => y[0])), Math.max(...ys.map((y) => y[1]))] : null;
  const conflicts = [];
  if (era) {
    for (const [re, label, since, src] of brand?.lines || []) if (re.test(`${p.brand || ''} ${p.model || ''} ${p.name || ''}`) && era[1] < since) conflicts.push({ text: `The era read is ${p.era}, but ${label} dates from ${since}.`, src: wrSource(src) });
    const y = (reference || caliber)?.years;
    if (y && ((y[0] && era[1] < y[0] - 3) || (y[1] && era[0] > y[1] + 3))) conflicts.push({ text: `The era read is ${p.era}, but ${reference ? `reference ${reference.ref}` : `caliber ${caliber.caliber}`} was made ${wrYears(y)}.`, src: wrSource((reference || caliber).src) });
  }
  return {
    brand: brand ? { name: brand.brand, country: brand.country } : null,
    caliber: caliber ? { ...caliber, src: wrSource(caliber.src) } : null,
    reference: reference ? { ...reference, src: wrSource(reference.src) } : null,
    conflicts,
    flags: (brand?.flags || []).filter(fits).map(line), dating: (brand?.date || []).filter(fits).map(line), facts: (brand?.facts || []).filter(fits).map(line),
    checked: WATCH_REF_CHECKED,
  };
}
