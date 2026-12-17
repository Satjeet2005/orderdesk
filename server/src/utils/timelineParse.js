// Reads "when do you want it" out of free text (Hinglish in Latin, Devanagari, Gurmukhi, English)
// into one of five buckets. Pure and deterministic, like inrAmount.js: the model's timeline label
// is only a hint, and where this parse finds a bucket it wins (a quote that exists in the message
// does not prove the label fits it: "agle mahine" once came back as "immediate").
//
//   within_2_weeks   up to 15 days ("15 din mein" is a fortnight)
//   one_to_3_months  16 days to 3 months
//   three_to_6_months  over 3 months up to 6 months
//   later            over 6 months
//   unknown          nothing found, only negated, or the evidence disagrees with itself
//
// Where the edges fall (counted in days, month = 30, year = 365; see bucketForDays):
//   "2 weeks" = 14 days is within_2_weeks; "3 weeks" = 21 days is one_to_3_months.
//   "3 months" = 90 days is one_to_3_months (exactly 3 months is the top of that bucket);
//   "4 months" = 120 days is three_to_6_months; "6 months" = 180 days is still three_to_6_months;
//   "7 months" is later. "a year", "about a year", "saal bhar" = 365 days is later.
//   "a couple" counts as 2 and "a few" as 3: "a couple of weeks" is within_2_weeks, "a few weeks" is
//   one_to_3_months, "a couple of months" and "a few months" are one_to_3_months.
// A count still needs a word of time around it ("in", "within", "after", "mein", "from now",
// "later"...): "about a year" on its own could be a past duration ("I looked for about a year"), so
// the approximators (about, around, lagbhag...) soften a count but never make one.
//
// Strong evidence (a count of days/weeks/months, "next month", a festival, a year, a month name)
// beats weak evidence (jaldi, abhi, asap), because "agle mahine tak shift hona hai, jaldi site
// visit" is about moving next month, not now. Strong matches that disagree give unknown.
// Whatever is not understood stays unknown: a wrong bucket costs more than a missing one.

export const BUCKETS = Object.freeze([
  'within_2_weeks',
  'one_to_3_months',
  'three_to_6_months',
  'later',
  'unknown',
]);

const MAX_TEXT = 1000;
const DAY_MS = 86_400_000;
const L = '(?<![\\p{L}\\p{M}\\p{N}])'; // not preceded by a letter, mark or digit
const R = '(?![\\p{L}\\p{M}\\p{N}])';
const nfc = (words) => words.map((w) => w.normalize('NFC')).join('|');

export function bucketForDays(days) {
  if (days <= 15) return 'within_2_weeks';
  if (days <= 92) return 'one_to_3_months';
  if (days <= 185) return 'three_to_6_months';
  return 'later';
}

// ---- vocabulary
const UNITS = [
  [nfc(['din', 'dino', 'dinon', 'day', 'days', 'दिन', 'ਦਿਨ', 'ਦਿਨਾਂ']), 1],
  [
    nfc([
      'hafte',
      'hafta',
      'haftay',
      'haftey',
      'hafton',
      'week',
      'weeks',
      'हफ्ते',
      'हफ़्ते',
      'हफ्ता',
      'हफ़्ता',
      'सप्ताह',
      'ਹਫ਼ਤੇ',
      'ਹਫ਼ਤਾ',
      'ਹਫ਼ਤਿਆਂ',
      'ਹਫਤੇ',
      'ਹਫਤਾ',
    ]),
    7,
  ],
  [
    nfc([
      'mahine',
      'mahina',
      'mahinay',
      'maheene',
      'maheena',
      'mhine',
      'mahino',
      'month',
      'months',
      'महीने',
      'महीना',
      'महिने',
      'महिना',
      'ਮਹੀਨੇ',
      'ਮਹੀਨਾ',
      'ਮਹੀਨਿਆਂ',
    ]),
    30,
  ],
  [nfc(['saal', 'sal', 'saalon', 'year', 'years', 'yr', 'yrs', 'साल', 'वर्ष', 'ਸਾਲ', 'ਸਾਲਾਂ']), 365],
];
const UNIT_RE_ALT = UNITS.map(([alt]) => alt).join('|');
const unitDays = (word) => {
  const w = word.normalize('NFC');
  for (const [alt, days] of UNITS) if (alt.split('|').includes(w)) return days;
  return null;
};

const NUMBER_WORDS = new Map(
  [
    [1, ['one', 'ek', 'एक', 'ਇੱਕ', 'ਇਕ', 'a', 'an']],
    [2, ['two', 'do', 'दो', 'ਦੋ', 'a couple of', 'a couple', 'couple of', 'couple']],
    [3, ['three', 'teen', 'तीन', 'ਤਿੰਨ', 'a few', 'few']],
    [4, ['four', 'char', 'chaar', 'चार', 'ਚਾਰ']],
    [5, ['five', 'paanch', 'panch', 'पाँच', 'पांच', 'ਪੰਜ']],
    [6, ['six', 'chhe', 'chah', 'che', 'छह', 'छः', 'ਛੇ']],
    [7, ['seven', 'saat', 'सात', 'ਸੱਤ']],
    [8, ['eight', 'aath', 'आठ', 'ਅੱਠ']],
    [9, ['nine', 'nau', 'नौ', 'ਨੌਂ', 'ਨੌ']],
    [10, ['ten', 'das', 'दस', 'ਦਸ']],
    [12, ['twelve', 'barah', 'baarah', 'बारह', 'ਬਾਰਾਂ']],
  ].flatMap(([n, ws]) => ws.map((w) => [w.normalize('NFC'), n])),
);
const NUM_WORD_ALT = [...NUMBER_WORDS.keys()]
  .sort((a, b) => b.length - a.length)
  .map((w) => w.replace(/ /g, '\\s+'))
  .join('|');
const NUM = `(?:\\d+(?:\\.\\d+)?|${NUM_WORD_ALT})`;
const toNum = (raw) => {
  const w = raw.replace(/\s+/g, ' ');
  return NUMBER_WORDS.has(w) ? NUMBER_WORDS.get(w) : Number(w);
};

// "in 2 weeks", "2 mahine mein", "15 din tak", "6 months later", "within 3 months"
const BEFORE = nfc(['in', 'within', 'after', 'by', 'next']);
const AFTER = nfc([
  'mein',
  'me',
  'tak',
  'baad',
  'bad',
  'andar',
  'bheetar',
  'later',
  'from now',
  'ke andar',
  'ke baad',
  'ke bad',
  'में',
  'तक',
  'बाद',
  'के अंदर',
  'के बाद',
  'ਵਿੱਚ',
  'ਵਿਚ',
  'ਤੱਕ',
  'ਤਕ',
  'ਬਾਅਦ',
  'ਅੰਦਰ',
  'ਦੇ ਅੰਦਰ',
  'ਦੇ ਬਾਅਦ',
]);
// "about", "around", "lagbhag": the count is approximate. Allowed between the word of time and the number.
const APPROX = nfc([
  'about',
  'around',
  'approx',
  'approximately',
  'roughly',
  'nearly',
  'almost',
  'lagbhag',
  'lagbag',
  'takriban',
  'करीब',
  'लगभग',
  'ਲਗਭਗ',
  'ਕਰੀਬ',
]);
const COUNT_RE = new RegExp(
  `(?:${L}(${BEFORE})\\s+)?(?:${L}(?:${APPROX})\\s+)?${L}(${NUM})(?:\\s*(?:-|–|to|se|ya|or)\\s*(${NUM}))?\\s*(${UNIT_RE_ALT})${R}(?:\\s+(${AFTER})${R})?`,
  'gu',
);

// "agle mahine", "next month", "agle hafte", "next week", "agle saal", "next year"
const NEXT = nfc([
  'agle',
  'agla',
  'agli',
  'next',
  'अगले',
  'अगला',
  'अगली',
  'ਅਗਲੇ',
  'ਅਗਲਾ',
  'ਅਗਲੀ',
  'ਅਗਲੀਂ',
  'aane wale',
  'aane wali',
  'आने वाले',
  'ਆਉਣ ਵਾਲੇ',
]);
const NEXT_RE = new RegExp(`${L}(${NEXT})\\s+(${UNIT_RE_ALT})${R}`, 'gu');

// A year, only with a preposition next to it ("2027 mein", "by 2027"), never a bare number
// (sector 2027, plot 2027).
const YEAR_PRE = nfc([
  'in',
  'by',
  'till',
  'until',
  'before',
  'during',
  'year',
  'saal',
  'साल',
  'ਸਾਲ',
]);
const YEAR_POST = nfc([
  'mein',
  'me',
  'tak',
  'ke',
  'tk',
  'में',
  'तक',
  'के',
  'ਵਿੱਚ',
  'ਵਿਚ',
  'ਤੱਕ',
  'ਤਕ',
  'ਦੇ',
]);
const YEAR_RE = new RegExp(
  `(?:${L}(${YEAR_PRE})\\s+)?${L}(20[2-4]\\d)${R}(?:\\s+(${YEAR_POST})${R})?`,
  'gu',
);

const MONTHS = [
  ['jan', 'january', 'जनवरी', 'ਜਨਵਰੀ'],
  ['feb', 'february', 'फरवरी', 'ਫ਼ਰਵਰੀ', 'ਫਰਵਰੀ'],
  ['mar', 'march', 'मार्च', 'ਮਾਰਚ'],
  ['apr', 'april', 'अप्रैल', 'ਅਪ੍ਰੈਲ', 'ਅਪਰੈਲ'],
  ['may', 'मई', 'ਮਈ'],
  ['jun', 'june', 'जून', 'ਜੂਨ'],
  ['jul', 'july', 'जुलाई', 'ਜੁਲਾਈ'],
  ['aug', 'august', 'अगस्त', 'ਅਗਸਤ'],
  ['sep', 'sept', 'september', 'सितंबर', 'सितम्बर', 'ਸਤੰਬਰ', 'ਸਤੰਬਰ'],
  ['oct', 'october', 'अक्टूबर', 'ਅਕਤੂਬਰ'],
  ['nov', 'november', 'नवंबर', 'नवम्बर', 'ਨਵੰਬਰ'],
  ['dec', 'december', 'दिसंबर', 'दिसम्बर', 'ਦਸੰਬਰ'],
];
const MONTH_INDEX = new Map(MONTHS.flatMap((ws, i) => ws.map((w) => [w.normalize('NFC'), i])));
const MONTH_ALT = [...MONTH_INDEX.keys()].sort((a, b) => b.length - a.length).join('|');
const MONTH_PRE = nfc(['in', 'by', 'till', 'until', 'before', 'during', 'end of', 'mid']);
const MONTH_POST = nfc(['mein', 'me', 'tak', 'ke', 'में', 'तक', 'के', 'ਵਿੱਚ', 'ਵਿਚ', 'ਤੱਕ', 'ਤਕ', 'ਦੇ']);
// A month name alone is not enough ("march" the verb, "may"): a preposition must touch it.
const MONTH_RE = new RegExp(
  `(?:${L}(${MONTH_PRE})\\s+(${MONTH_ALT})${R})|(?:${L}(${MONTH_ALT})\\s+(?:${MONTH_POST})${R})`,
  'gu',
);

// Dates are for bucketing only (weeks of error do not change a bucket); extend the table when it
// runs out: after its last year a festival is simply not understood (unknown).
const FESTIVALS = [
  [
    nfc(['diwali', 'deepawali', 'दिवाली', 'दीवाली', 'दीपावली', 'दिवाळी', 'ਦੀਵਾਲੀ', 'ਦਿਵਾਲੀ']),
    ['2026-11-08', '2027-10-29', '2028-10-17', '2029-11-05', '2030-10-26'],
  ],
  [
    nfc(['dussehra', 'dusshera', 'dasara', 'dasehra', 'दशहरा', 'दशहरे', 'ਦੁਸਹਿਰਾ', 'ਦੁਸਹਿਰੇ']),
    ['2026-10-20', '2027-10-09', '2028-09-28', '2029-10-17', '2030-10-06'],
  ],
  [nfc(['holi', 'होली', 'ਹੋਲੀ']), ['2027-03-22', '2028-03-11', '2029-03-01', '2030-03-20']],
  [
    nfc(['baisakhi', 'vaisakhi', 'वैसाखी', 'बैसाखी', 'ਵਿਸਾਖੀ']),
    ['2027-04-14', '2028-04-13', '2029-04-13', '2030-04-14'],
  ],
  [nfc(['lohri', 'लोहड़ी', 'ਲੋਹੜੀ']), ['2027-01-13', '2028-01-13', '2029-01-13', '2030-01-13']],
  [
    nfc(['christmas', 'xmas', 'क्रिसमस', 'ਕ੍ਰਿਸਮਸ']),
    ['2026-12-25', '2027-12-25', '2028-12-25', '2029-12-25', '2030-12-25'],
  ],
];
const FESTIVAL_RE = new RegExp(
  `${L}(${FESTIVALS.map(([alt]) => alt).join('|')})${R}(?:\\s+(?:${nfc(['tak', 'se pehle', 'ke baad', 'ke pehle', 'ke aas paas', 'ke bad', 'तक', 'से पहले', 'के बाद', 'ਤੱਕ', 'ਤਕ', 'ਤੋਂ ਪਹਿਲਾਂ', 'ਦੇ ਬਾਅਦ'])})${R})?`,
  'gu',
);

// Fixed phrases. Strong ones name a day or period; weak ones only say "fast".
const STRONG_PHRASES = [
  [
    'within_2_weeks',
    [
      'today',
      'tomorrow',
      'tonight',
      'this week',
      'next week',
      'aaj',
      'aaj hi',
      'kal',
      'parso',
      'is hafte',
      'isi hafte',
      'is week',
      'आज',
      'कल',
      'परसों',
      'इस हफ्ते',
      'इस हफ़्ते',
      'ਅੱਜ',
      'ਕੱਲ੍ਹ',
      'ਕੱਲ',
      'ਪਰਸੋਂ',
      'ਇਸ ਹਫ਼ਤੇ',
      'ਇਸ ਹਫਤੇ',
    ],
  ],
  [
    'later',
    ['next year', 'agle saal', 'agla saal', 'अगले साल', 'ਅਗਲੇ ਸਾਲ', 'naye saal', 'नए साल', 'ਨਵੇਂ ਸਾਲ'],
  ],
];
// "saal bhar mein" (in about a year), "mahine bhar baad", "hafte bhar mein": a unit plus "bhar" and a
// word of time. Without the word of time ("saal bhar barish") it is not a time frame.
const BHAR_AFTER = [
  'mein',
  'me',
  'baad',
  'tak',
  'ke baad',
  'ke andar',
  'में',
  'बाद',
  'तक',
  'के बाद',
  'के अंदर',
  'ਵਿੱਚ',
  'ਵਿਚ',
  'ਬਾਅਦ',
  'ਤੱਕ',
  'ਦੇ ਬਾਅਦ',
];
const bhar = (units) => units.flatMap((u) => BHAR_AFTER.map((a) => `${u} ${a}`));
STRONG_PHRASES.push(
  ['later', bhar(['saal bhar', 'sal bhar', 'साल भर', 'ਸਾਲ ਭਰ'])],
  ['one_to_3_months', bhar(['mahine bhar', 'mahina bhar', 'महीने भर', 'महीना भर', 'ਮਹੀਨੇ ਭਰ'])],
  ['within_2_weeks', bhar(['hafte bhar', 'hafta bhar', 'हफ्ते भर', 'ਹਫ਼ਤੇ ਭਰ', 'ਹਫਤੇ ਭਰ'])],
);
const WEAK_PHRASES = [
  [
    'within_2_weeks',
    [
      'abhi',
      'abhi se',
      'turant',
      'turat',
      'foran',
      'jaldi',
      'jald',
      'jldi',
      'immediately',
      'immediate',
      'right away',
      'right now',
      'asap',
      'urgent',
      'urgently',
      'at once',
      'अभी',
      'तुरंत',
      'तुरन्त',
      'फौरन',
      'जल्दी',
      'जल्द',
      'ਹੁਣੇ',
      'ਹੁਣ ਹੀ',
      'ਤੁਰੰਤ',
      'ਫੌਰਨ',
      'ਜਲਦੀ',
      'ਛੇਤੀ',
    ],
  ],
];
const phraseRe = (words) =>
  new RegExp(
    `${L}(?:${words
      .map((w) => w.normalize('NFC').replace(/ /g, '\\s+'))
      .sort((a, b) => b.length - a.length)
      .join('|')})${R}`,
    'gu',
  );
// Browsing or "no hurry": the visitor says outright that there is no deadline. This is meaning, not
// a negation next to one word, so it works wherever it sits in the message: in "Abhi sirf dekh raha
// hu, koi jaldi nahi" the cue "abhi" is in another clause from "nahi". It cancels the weak "fast"
// cues (abhi, jaldi, urgent...) and stops the model's label from being used. A concrete time frame
// ("in 3 months", "next month", a festival) still wins: "just looking, will buy in 3 months".
// Phrases need their own words ("sirf dekh", "just browsing"): "dekh raha hu" alone is "I am
// looking for one", which is an active search, and "just looking for a 2BHK" is the same.
export const BROWSING_PHRASES = [
  // English
  'just browsing',
  'just exploring',
  'just looking around',
  'just looking at options',
  'only browsing',
  'only exploring',
  'only looking around',
  'window shopping',
  'no hurry',
  'no rush',
  'no urgency',
  'not in a hurry',
  'not in any hurry',
  'not in a rush',
  'not in any rush',
  'not urgent',
  // Hinglish
  'sirf dekh',
  'bas dekh',
  'jaldi nahi',
  'hurry nahi',
  'rush nahi',
  'urgency nahi',
  'jaldi nhi',
  'jldi nahi',
  'jaldbazi nahi',
  'urgent nahi',
  'urgent nhi',
  'aaram se',
  'aram se',
  // Devanagari
  'सिर्फ देख',
  'सिर्फ़ देख',
  'केवल देख',
  'बस देख',
  'जल्दी नहीं',
  'जल्दी नही',
  'जल्दबाजी नहीं',
  'जल्दबाज़ी नहीं',
  'आराम से',
  // Gurmukhi
  'ਸਿਰਫ਼ ਦੇਖ',
  'ਸਿਰਫ ਦੇਖ',
  'ਬੱਸ ਦੇਖ',
  'ਕਾਹਲੀ ਨਹੀਂ',
  'ਜਲਦੀ ਨਹੀਂ',
  'ਆਰਾਮ ਨਾਲ',
];
const BROWSING = phraseRe(BROWSING_PHRASES);
const STRONG = STRONG_PHRASES.map(([bucket, ws]) => [bucket, phraseRe(ws)]);
const WEAK = WEAK_PHRASES.map(([bucket, ws]) => [bucket, phraseRe(ws)]);

// A negation right next to a match cancels it: "abhi nahi", "not urgent", "koi jaldi nahi",
// "no rush". Looked for a few characters before and after.
const NEGATION = new RegExp(
  `${L}(?:${nfc([
    'not',
    'no',
    "don't",
    'dont',
    'never',
    'nahi',
    'nahin',
    'nhi',
    'nahee',
    'na',
    'mat',
    'without',
    'नहीं',
    'नही',
    'न',
    'ਨਹੀਂ',
    'ਨਹੀ',
    'ਨਾ',
    'ਨਹੀਂ',
  ])})${R}`,
  'u',
);
const NEGATION_WINDOW = 14;
// Only the same clause counts: a comma, full stop, semicolon or "but/lekin/par" ends the window.
const CLAUSE_END = /[,.;!?\n]|(?<![\p{L}\p{M}])(?:but|lekin|par|magar|और|लेकिन|ਪਰ)(?![\p{L}\p{M}])/u;
const isNegated = (text, start, end) => {
  const before = text.slice(Math.max(0, start - NEGATION_WINDOW), start);
  const after = text.slice(end, end + NEGATION_WINDOW);
  const cutBefore = before.split(CLAUSE_END).pop();
  const cutAfter = after.split(CLAUSE_END)[0];
  return NEGATION.test(cutBefore) || NEGATION.test(cutAfter);
};

const DIGIT_SETS = ['०१२३४५६७८९', '੦੧੨੩੪੫੬੭੮੯'];
function prepare(raw) {
  let t = raw.normalize('NFC').toLowerCase();
  for (const set of DIGIT_SETS) {
    t = t.replace(new RegExp(`[${set}]`, 'g'), (d) => String(set.indexOf(d)));
  }
  return t;
}

const blank = (text, start, end) =>
  text.slice(0, start) + ' '.repeat(end - start) + text.slice(end);
const startOfDay = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

function festivalDays(dates, now) {
  const today = startOfDay(now);
  const next = dates.map((d) => Date.parse(`${d}T00:00:00Z`)).find((ms) => ms >= today);
  return next === undefined ? null : Math.round((next - today) / DAY_MS);
}

// Days until the middle of the next occurrence of a month (this month counts as unknown: it is
// too close to call between "this fortnight" and "next month").
function monthDays(index, now) {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  if (index === m) return null;
  const year = index > m ? y : y + 1;
  return Math.round((Date.UTC(year, index, 15) - startOfDay(now)) / DAY_MS);
}

/**
 * @param {string} rawText the visitor's words
 * @param {Date} [now] injected clock (used for years, months and festivals)
 * @returns {{ bucket: string, strength: 'strong'|'weak'|null, matched: string[], quote: string, negated: boolean }}
 *   `quote`: the words that decided the bucket, as read (lower-cased, digits as 0-9); '' if none.
 *   `negated`: a cue was found but cancelled ("jaldi nahi"); the caller must not fall back to a
 *   model label that would say the opposite.
 */
export function parseTimeline(rawText, now = new Date()) {
  const none = { bucket: 'unknown', strength: null, matched: [], quote: '', negated: false };
  if (typeof rawText !== 'string' || rawText.trim() === '') return none;
  let text = prepare(rawText.slice(0, MAX_TEXT));
  const strong = [];
  const weak = [];
  let negated = false;
  const browsing = text.search(BROWSING) >= 0;
  const take = (list, bucket, m, label) => {
    const start = m.index;
    const end = m.index + m[0].length;
    if (isNegated(text, start, end)) negated = true;
    else list.push({ bucket, label, quote: m[0].trim() });
    return [start, end];
  };
  const run = (re, list, onMatch) => {
    const spans = [];
    for (const m of [...text.matchAll(re)]) {
      const hit = onMatch(m);
      if (hit === undefined) continue;
      const [start, end] = take(list, hit.bucket, m, hit.label);
      spans.push([start, end]);
    }
    for (const [s, e] of spans) text = blank(text, s, e); // a span is read once
  };

  run(FESTIVAL_RE, strong, (m) => {
    const entry = FESTIVALS.find(([alt]) => alt.split('|').includes(m[1].normalize('NFC')));
    const days = entry && festivalDays(entry[1], now);
    return days == null ? undefined : { bucket: bucketForDays(days), label: 'festival' };
  });

  run(NEXT_RE, strong, (m) => {
    const days = unitDays(m[2]);
    if (days === null) return undefined;
    // next week is within two weeks; next month is one to three months; next year is later.
    return {
      bucket:
        days === 7
          ? 'within_2_weeks'
          : days === 30
            ? 'one_to_3_months'
            : days === 365
              ? 'later'
              : undefined,
      label: 'next',
    };
  });

  run(COUNT_RE, strong, (m) => {
    const [, before, a, b, unit, after] = m;
    // "2 saal purana ghar": a count of years or months with no "in/within/after" word is a
    // description of something else, not a time frame.
    if (!before && !after) return undefined;
    const days = unitDays(unit);
    const first = toNum(a);
    const second = b === undefined ? first : toNum(b);
    if (days === null || !Number.isFinite(first) || !Number.isFinite(second)) return undefined;
    const lo = bucketForDays(Math.round(Math.min(first, second) * days));
    const hi = bucketForDays(Math.round(Math.max(first, second) * days));
    return { bucket: lo === hi ? lo : 'unknown', label: 'count' };
  });

  run(YEAR_RE, strong, (m) => {
    const [, pre, year, post] = m;
    if (!pre && !post) return undefined;
    const nowYear = now.getUTCFullYear();
    // The current year says nothing about the month; a later year is far enough to call "later".
    return Number(year) > nowYear ? { bucket: 'later', label: 'year' } : undefined;
  });

  run(MONTH_RE, strong, (m) => {
    const word = (m[2] ?? m[3]).normalize('NFC');
    const days = monthDays(MONTH_INDEX.get(word), now);
    return days == null ? undefined : { bucket: bucketForDays(days), label: 'month' };
  });

  for (const [bucket, re] of STRONG) {
    run(re, strong, () => ({ bucket, label: 'phrase' }));
  }
  for (const [bucket, re] of WEAK) {
    run(re, weak, () => ({ bucket, label: 'phrase' }));
  }

  const pick = (list, strength) => {
    const buckets = new Set(list.map((x) => x.bucket));
    if (buckets.size === 0) return null;
    const bucket = buckets.size === 1 ? [...buckets][0] : 'unknown';
    return {
      bucket,
      strength,
      matched: list.map((x) => x.label),
      quote: bucket === 'unknown' ? '' : (list.find((x) => x.bucket === bucket)?.quote ?? ''),
      negated,
    };
  };
  if (browsing && strong.length === 0) return { ...none, negated: true };
  return pick(strong, 'strong') ?? pick(weak, 'weak') ?? { ...none, negated };
}

/** The bucket only. */
export const timelineBucket = (text, now) => parseTimeline(text, now).bucket;
