// Reads an Indian budget phrase ("60 lakh tak", "1.25 crore", "25-30 lakh", "₹45,00,000") into a
// paise range. Pure and deterministic: the model's own reading of a budget is only a hint, this
// parse wins when the text is there (PRD 11.2). Money is integer paise everywhere.

const PAISE_PER_RUPEE = 100;
const MAX_RUPEES = 500 * 10_000_000; // 500 crore; anything above is dropped as implausible
const MIN_UNITLESS_RUPEES = 100; // a bare "50" is almost certainly a forgotten unit, not ₹50
const MAX_TEXT = 200;

const CRORE = 10_000_000;
const LAKH = 100_000;
const THOUSAND = 1_000;

// Written in NFC and matched against NFC text: Devanagari ड़ and Gurmukhi ਜ਼ are composition
// exclusions, so "NFC of the pattern" and "NFC of the input" are the only forms that line up.
const UNITS = [
  ['crores', CRORE],
  ['crore', CRORE],
  ['cr', CRORE],
  ['करोड़', CRORE],
  ['करोड', CRORE],
  ['ਕਰੋੜ', CRORE],
  ['lakhs', LAKH],
  ['lakh', LAKH],
  ['lacs', LAKH],
  ['lac', LAKH],
  ['l', LAKH],
  ['लाख', LAKH],
  ['ਲੱਖ', LAKH],
  ['thousand', THOUSAND],
  ['hazaar', THOUSAND],
  ['hazar', THOUSAND],
  ['hajar', THOUSAND],
  ['k', THOUSAND],
  ['हज़ार', THOUSAND],
  ['हजार', THOUSAND],
  ['ਹਜ਼ਾਰ', THOUSAND],
].map(([word, mult]) => [word.normalize('NFC'), mult]);

const UNIT_MULT = new Map(UNITS.map(([w, m]) => [w, m]));
const UNIT_ALT = UNITS.map(([w]) => w)
  .sort((a, b) => b.length - a.length)
  .join('|');
// number, optional unit (which must not run into more letters: "60 lakhs" yes, "60 lakhfoo" no)
const AMOUNT_RE = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:(${UNIT_ALT})(?![\\p{L}\\p{M}]))?`, 'gu');

const DIGIT_SETS = ['०१२३४५६७८९', '੦੧੨੩੪੫੬੭੮੯']; // Devanagari, Gurmukhi

const RANGE_JOINER = /^\s*(?:-|–|—|to|se|ya|or|and|aur|ਤੋਂ|से)\s*$/u;
const COMPOUND_JOINER = /^\s*(?:and|aur|\+)?\s*$/u;
const UPPER_BOUND =
  /(?<![\p{L}\p{M}])(?:tak|upto|up to|under|below|max|maximum|within|not more than|at most|less than|तक|ਤੱਕ)(?![\p{L}\p{M}])/u;
const LOWER_BOUND =
  /(?<![\p{L}\p{M}])(?:above|over|minimum|min|atleast|at least|(?<!not )more than|se upar|se zyada|starting)(?![\p{L}\p{M}])|\+/u;

function prepare(raw) {
  let t = raw.normalize('NFC').toLowerCase();
  for (const set of DIGIT_SETS) {
    t = t.replace(new RegExp(`[${set}]`, 'g'), (d) => String(set.indexOf(d)));
  }
  return t
    .replace(/[₹]|\brs\.?(?=\s|\d)|\binr\b|\brupees?\b|\brupaye\b|\/-/g, ' ')
    .replace(/(?<=\d),(?=\d)/g, ''); // 45,00,000 -> 4500000
}

// One amount in rupees, or null when its pieces cannot be added up sensibly.
function toRupees(match) {
  const value = Number(match.value);
  if (!Number.isFinite(value)) return null;
  return value * (match.mult ?? 1);
}

function collectAmounts(text) {
  const raw = [...text.matchAll(AMOUNT_RE)].map((m) => ({
    value: m[1],
    mult: m[2] ? UNIT_MULT.get(m[2]) : null,
    start: m.index,
    end: m.index + m[0].trimEnd().length,
  }));
  // "5 crore 25 lakh" and "1 lakh 20 hazaar": consecutive unit amounts in falling order are summed.
  const merged = [];
  for (const cur of raw) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.mult &&
      cur.mult &&
      cur.mult < prev.lastMult &&
      COMPOUND_JOINER.test(text.slice(prev.end, cur.start))
    ) {
      prev.extra += Number(cur.value) * cur.mult;
      prev.lastMult = cur.mult;
      prev.end = cur.end;
    } else {
      merged.push({ ...cur, extra: 0, lastMult: cur.mult });
    }
  }
  return merged;
}

function rupeesOf(a) {
  const base = toRupees(a);
  return base === null ? null : base + a.extra;
}

function plausible(rupees, hadUnit) {
  if (!Number.isFinite(rupees) || rupees <= 0 || rupees > MAX_RUPEES) return false;
  return hadUnit || rupees >= MIN_UNITLESS_RUPEES;
}

const toPaise = (rupees) => Math.round(rupees * PAISE_PER_RUPEE);

/**
 * Parses a budget phrase. Returns `{ minPaise, maxPaise }` (either side may be null for an open
 * bound such as "60 lakh tak"), or null when there is no amount or it is not believable.
 */
export function parseInrBudget(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.length > MAX_TEXT) return null;
  const text = prepare(trimmed);
  const amounts = collectAmounts(text);
  if (amounts.length === 0 || amounts.length > 2) return null;

  let first = amounts[0];
  if (amounts.length === 2) {
    const [a, b] = amounts;
    if (!RANGE_JOINER.test(text.slice(a.end, b.start))) return null;
    // "25-30 lakh": the unit written once applies to both ends.
    if (!a.mult && b.mult) first = { ...a, mult: b.mult };
    const lo = rupeesOf(first);
    const hi = rupeesOf(b);
    if (lo === null || hi === null) return null;
    if (!plausible(lo, Boolean(first.mult)) || !plausible(hi, Boolean(b.mult))) return null;
    const [min, max] = lo <= hi ? [lo, hi] : [hi, lo];
    return { minPaise: toPaise(min), maxPaise: toPaise(max) };
  }

  const rupees = rupeesOf(first);
  if (rupees === null || !plausible(rupees, Boolean(first.mult))) return null;
  const paise = toPaise(rupees);
  const upper = UPPER_BOUND.test(text);
  const lower = LOWER_BOUND.test(text);
  if (upper && !lower) return { minPaise: null, maxPaise: paise };
  if (lower && !upper) return { minPaise: paise, maxPaise: null };
  return { minPaise: paise, maxPaise: paise };
}

const isPaise = (v) => Number.isSafeInteger(v) && v > 0 && v <= MAX_RUPEES * PAISE_PER_RUPEE;

/**
 * Chooses the budget to store. With budget text, the deterministic parse wins over the model.
 * Without a parsable text, the model's numbers are kept only if they are sane integers.
 * `source` says which one was used; `disagreed` is true when both existed and differed.
 */
export function resolveBudget({ text, modelMinPaise, modelMaxPaise }) {
  const modelMin = isPaise(modelMinPaise) ? modelMinPaise : null;
  const modelMax = isPaise(modelMaxPaise) ? modelMaxPaise : null;
  const hasModel = modelMin !== null || modelMax !== null;
  const parsed = parseInrBudget(text);
  if (parsed) {
    const disagreed = hasModel && (parsed.minPaise !== modelMin || parsed.maxPaise !== modelMax);
    return { ...parsed, source: 'parsed', disagreed };
  }
  if (hasModel && !(modelMin !== null && modelMax !== null && modelMin > modelMax)) {
    return { minPaise: modelMin, maxPaise: modelMax, source: 'model', disagreed: false };
  }
  return { minPaise: null, maxPaise: null, source: 'none', disagreed: false };
}
