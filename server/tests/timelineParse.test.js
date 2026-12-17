import { describe, it, expect } from 'vitest';
import {
  BROWSING_PHRASES,
  bucketForDays,
  parseTimeline,
  timelineBucket,
} from '../src/utils/timelineParse.js';

// "Today" is fixed: years, months and festivals are read against it.
const NOW = new Date('2026-12-17T10:00:00Z');
const bucket = (text, now = NOW) => timelineBucket(text, now);

describe('timelineParse: Hinglish and English', () => {
  it.each([
    ['agle mahine', 'one_to_3_months'],
    ['Agle mahine tak shift hona hai', 'one_to_3_months'],
    ['next month', 'one_to_3_months'],
    ['next week', 'within_2_weeks'],
    ['agle hafte', 'within_2_weeks'],
    ['agle saal', 'later'],
    ['next year', 'later'],
    ['abhi chahiye', 'within_2_weeks'],
    ['turant', 'within_2_weeks'],
    ['immediately', 'within_2_weeks'],
    ['ASAP please', 'within_2_weeks'],
    ['aaj hi visit karna hai', 'within_2_weeks'],
    ['kal aa sakte hain', 'within_2_weeks'],
    ['15 din mein', 'within_2_weeks'],
    ['10 days', 'unknown'], // a count with no "in / within / mein" is not a time frame
    ['in 10 days', 'within_2_weeks'],
    ['20 din mein', 'one_to_3_months'],
    ['2 hafte mein', 'within_2_weeks'],
    ['do hafte mein', 'within_2_weeks'],
    ['within 3 months', 'one_to_3_months'],
    ['2 mahine mein', 'one_to_3_months'],
    ['4 mahine baad', 'three_to_6_months'],
    ['6 months later', 'three_to_6_months'],
    ['8 mahine mein', 'later'],
    ['ek saal baad', 'later'],
    ['in 1 year', 'later'],
    ['2027 mein', 'later'],
    ['by 2027', 'later'],
    ['diwali tak', 'later'],
    ['Diwali se pehle', 'later'],
    ['christmas tak', 'within_2_weeks'],
    ['lohri tak', 'one_to_3_months'],
    ['holi ke baad', 'three_to_6_months'],
    ['in march', 'one_to_3_months'],
    ['june tak', 'three_to_6_months'],
  ])('%s -> %s', (text, expected) => {
    expect(bucket(text)).toBe(expected);
  });
});

describe('timelineParse: Devanagari and Gurmukhi', () => {
  it.each([
    ['अगले महीने', 'one_to_3_months'],
    ['अगले हफ्ते', 'within_2_weeks'],
    ['अगले साल', 'later'],
    ['अभी चाहिए', 'within_2_weeks'],
    ['तुरंत', 'within_2_weeks'],
    ['जल्दी', 'within_2_weeks'],
    ['१५ दिन में', 'within_2_weeks'],
    ['२ महीने में', 'one_to_3_months'],
    ['छह महीने बाद', 'three_to_6_months'],
    ['दिवाली तक', 'later'],
    ['२०२७ में', 'later'],
    ['ਅਗਲੇ ਮਹੀਨੇ', 'one_to_3_months'],
    ['ਅਗਲੇ ਹਫ਼ਤੇ', 'within_2_weeks'],
    ['ਹੁਣੇ', 'within_2_weeks'],
    ['ਤੁਰੰਤ', 'within_2_weeks'],
    ['ਜਲਦੀ', 'within_2_weeks'],
    ['15 ਦਿਨਾਂ ਵਿੱਚ', 'within_2_weeks'],
    ['੧੫ ਦਿਨਾਂ ਵਿੱਚ', 'within_2_weeks'],
    ['ਦੀਵਾਲੀ ਤੱਕ', 'later'],
    ['੨੦੨੭ ਵਿੱਚ', 'later'],
  ])('%s -> %s', (text, expected) => {
    expect(bucket(text)).toBe(expected);
  });
});

describe('timelineParse: negation, ambiguity, nothing', () => {
  it.each([
    'abhi nahi',
    'abhi nahin chahiye',
    'jaldi nahi hai',
    'not urgent',
    'not immediately',
    'no hurry',
    'अभी नहीं',
    'जल्दी नहीं है',
    'ਹੁਣੇ ਨਹੀਂ',
    'ਜਲਦੀ ਨਹੀਂ',
    'dekh raha hoon',
    'baad mein batata hoon',
    'call me later',
    'some day',
    '',
    '   ',
    '2BHK chahiye, budget 60 lakh tak',
    '2 saal purana ghar chahiye',
    '3 months old building',
    'sector 2027',
    'march karte hue aaya',
    'may I visit',
    'december mein', // this month: too close to call
    '2026 mein', // this year says nothing about the month
  ])('%j -> unknown', (text) => {
    expect(bucket(text)).toBe('unknown');
  });

  it('a negated cue is dropped but the rest of the sentence still counts', () => {
    expect(bucket('urgent nahi hai, agle mahine tak chahiye')).toBe('one_to_3_months');
    expect(bucket('abhi nahi, 6 mahine baad')).toBe('three_to_6_months');
  });

  it('a negation in the NEXT clause does not cancel the cue before the comma', () => {
    expect(bucket('jaldi chahiye, nahi to koi aur dekhenge')).toBe('within_2_weeks');
    expect(bucket('nahi pata, abhi chahiye')).toBe('within_2_weeks');
  });

  it('strong evidence that disagrees with itself is unknown (never a guess)', () => {
    expect(bucket('next week ya next month')).toBe('unknown');
    expect(bucket('kal aur 2027 mein')).toBe('unknown');
    expect(bucket('in 2 weeks and in 8 months')).toBe('unknown');
  });

  it('a range that crosses a bucket edge is unknown; inside one bucket it is fine', () => {
    expect(bucket('in 2-3 weeks')).toBe('unknown');
    expect(bucket('in 2-3 months')).toBe('one_to_3_months');
    expect(bucket('3 se 4 mahine mein')).toBe('unknown');
  });

  it('strong beats weak: "next month ... jaldi site visit" is about moving next month', () => {
    const msg =
      'Namaste, mujhe Sector 70 Mohali ke paas 2BHK flat chahiye, budget 60 lakh tak hai. Agle mahine tak shift hona hai, jaldi site visit karwa dijiye.';
    expect(bucket(msg)).toBe('one_to_3_months');
    expect(parseTimeline(msg, NOW).strength).toBe('strong');
    expect(parseTimeline('jaldi chahiye', NOW)).toMatchObject({
      bucket: 'within_2_weeks',
      strength: 'weak',
    });
  });

  it('non-strings and absurd input never throw', () => {
    for (const v of [null, undefined, 42, {}, [], true]) expect(bucket(v)).toBe('unknown');
    expect(bucket('a'.repeat(200_000))).toBe('unknown');
    expect(bucket('in 1 '.repeat(50_000))).toBe('unknown');
  });

  it('only the first 1000 characters are read', () => {
    expect(bucket(`${'x '.repeat(600)}abhi chahiye`)).toBe('unknown');
  });
});

describe('timelineParse: negated flag', () => {
  it('says when a cue was found but cancelled, so no model label can contradict it', () => {
    expect(parseTimeline('jaldi nahi', NOW)).toMatchObject({ bucket: 'unknown', negated: true });
    expect(parseTimeline('dekh raha hoon', NOW)).toMatchObject({
      bucket: 'unknown',
      negated: false,
    });
    expect(parseTimeline('abhi nahi, agle mahine', NOW)).toMatchObject({
      bucket: 'one_to_3_months',
      negated: true,
    });
  });
});

describe('timelineParse: the clock', () => {
  it('years, months and festivals are read against "now"', () => {
    expect(bucket('2027 mein', new Date('2027-02-01T00:00:00Z'))).toBe('unknown');
    expect(bucket('diwali tak', new Date('2027-09-01T00:00:00Z'))).toBe('one_to_3_months');
    expect(bucket('diwali tak', new Date('2027-10-20T00:00:00Z'))).toBe('within_2_weeks');
    expect(bucket('diwali tak', new Date('2027-10-29T08:00:00Z'))).toBe('within_2_weeks'); // today counts
    expect(bucket('june tak', new Date('2026-05-01T00:00:00Z'))).toBe('one_to_3_months');
  });

  it('a festival table that has run out is not understood (unknown), not guessed', () => {
    expect(bucket('diwali tak', new Date('2031-01-01T00:00:00Z'))).toBe('unknown');
  });
});

describe('bucketForDays: the edges', () => {
  it.each([
    [0, 'within_2_weeks'],
    [15, 'within_2_weeks'],
    [16, 'one_to_3_months'],
    [92, 'one_to_3_months'],
    [93, 'three_to_6_months'],
    [185, 'three_to_6_months'],
    [186, 'later'],
    [1000, 'later'],
  ])('%i days -> %s', (days, expected) => {
    expect(bucketForDays(days)).toBe(expected);
  });
});

describe('timelineParse: browsing and "no hurry" mean no timeline', () => {
  // The original miss, then the same idea in every language and phrasing. None may become a bucket.
  it.each([
    'Abhi sirf dekh raha hu, koi jaldi nahi.',
    'Flat ki price kya hai? Abhi sirf dekh raha hu, koi jaldi nahi.',
    'abhi sirf dekh rahi hu',
    'abhi sirf dekh rahe hain',
    'sirf dekh raha hu abhi',
    'koi jaldi nahi hai, abhi plan bana raha hu',
    'jaldi nahi, abhi options dekh raha hu',
    'no hurry',
    'There is no hurry, I want to see options right now',
    "I'm not in a hurry, just browsing",
    'not in a hurry at all, abhi dekh raha hu',
    'just browsing right now',
    'just exploring, asap is not needed',
    'only looking around at the moment, no rush',
    'बस देख रहा हूँ अभी, कोई जल्दी नहीं',
    'अभी सिर्फ देख रहे हैं, कोई जल्दी नहीं।',
    'जल्दी नहीं है, अभी सिर्फ़ देख रही हूँ',
    'ਹੁਣੇ ਸਿਰਫ਼ ਦੇਖ ਰਿਹਾ ਹਾਂ, ਕੋਈ ਕਾਹਲੀ ਨਹੀਂ',
    'ਹਾਲੇ ਸਿਰਫ਼ ਦੇਖ ਰਹੇ ਹਾਂ, ਕੋਈ ਕਾਹਲੀ ਨਹੀਂ।',
    'ਕੋਈ ਜਲਦੀ ਨਹੀਂ, ਹੁਣੇ ਬੱਸ ਦੇਖ ਰਹੀ ਹਾਂ',
    'aaram se, abhi bas dekh rahe hain',
  ])('%s -> unknown, and the model label is not used either', (text) => {
    expect(parseTimeline(text, NOW)).toMatchObject({ bucket: 'unknown', negated: true });
  });

  it('a concrete time frame still wins over "just looking"', () => {
    expect(bucket('just browsing, but I will buy in 3 months')).toBe('one_to_3_months');
    expect(bucket('sirf dekh raha hu, 6 mahine baad lena hai')).toBe('three_to_6_months');
    expect(bucket('koi jaldi nahi, agle mahine tak dekhenge')).toBe('one_to_3_months');
    expect(bucket('कोई जल्दी नहीं, 2 साल बाद लेना है')).toBe('later');
    expect(bucket('ਕੋਈ ਕਾਹਲੀ ਨਹੀਂ, ਕੱਲ੍ਹ ਸਾਈਟ ਵਿਜ਼ਿਟ ਕਰਨੀ ਹੈ')).toBe('within_2_weeks');
  });

  it('an active search is not browsing: "dekh raha hu" and "looking for" alone say nothing against urgency', () => {
    expect(bucket('2bhk dekh raha hu, jaldi chahiye')).toBe('within_2_weeks');
    expect(bucket('I am looking for a 2BHK, need it urgently')).toBe('within_2_weeks');
    expect(bucket('just looking for a flat, urgent')).toBe('within_2_weeks');
    expect(bucket('abhi chahiye 2bhk')).toBe('within_2_weeks');
  });

  it('words that merely contain a browsing phrase do not count', () => {
    expect(bucket('no hurrying, I need it urgentlyx')).toBe('unknown'); // nothing recognised, not a bucket
    expect(bucket('this is urgent, norush1')).toBe('within_2_weeks');
  });

  it('a lone "urgent" with no browsing words still counts', () => {
    expect(bucket('urgent')).toBe('within_2_weeks');
    expect(parseTimeline('urgent', NOW).negated).toBe(false);
  });
});

const EXPECTED_BROWSING_PHRASES = [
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
  'सिर्फ देख',
  'सिर्फ़ देख',
  'केवल देख',
  'बस देख',
  'जल्दी नहीं',
  'जल्दी नही',
  'जल्दबाजी नहीं',
  'जल्दबाज़ी नहीं',
  'आराम से',
  'ਸਿਰਫ਼ ਦੇਖ',
  'ਸਿਰਫ ਦੇਖ',
  'ਬੱਸ ਦੇਖ',
  'ਕਾਹਲੀ ਨਹੀਂ',
  'ਜਲਦੀ ਨਹੀਂ',
  'ਆਰਾਮ ਨਾਲ',
];

describe('timelineParse: every browsing phrase works on its own', () => {
  it('the phrase list is exactly the one written here (a change must be a decision)', () => {
    expect(BROWSING_PHRASES).toEqual(EXPECTED_BROWSING_PHRASES);
  });
  // "abhi" (now) sits before a comma, so the only thing that can cancel it is the phrase itself.
  it('without a phrase the weak cue counts', () => {
    expect(bucket('abhi pooch raha hu, bas itna hi')).toBe('within_2_weeks');
  });
  it.each(EXPECTED_BROWSING_PHRASES)('"%s"', (phrase) => {
    expect(parseTimeline(`abhi pooch raha hu, ${phrase} hai`, NOW)).toMatchObject({
      bucket: 'unknown',
      negated: true,
    });
  });
  it('there is a phrase in each script', () => {
    expect(BROWSING_PHRASES.some((p) => /\p{Script=Devanagari}/u.test(p))).toBe(true);
    expect(BROWSING_PHRASES.some((p) => /\p{Script=Gurmukhi}/u.test(p))).toBe(true);
    expect(BROWSING_PHRASES.some((p) => /^[a-z ]+$/.test(p))).toBe(true);
  });
});

describe('timelineParse: approximate and spelled-out time frames', () => {
  it.each([
    // the two evaluation cases t02 and t05, word for word
    [
      'Hi, I want to buy a 3 BHK, around 1.2 crore. Planning to purchase in about 3 months.',
      'one_to_3_months',
    ],
    ['I am interested in a flat but I will only buy in about a year from now.', 'later'],
    // "in about / around N units"
    ['in about 3 months', 'one_to_3_months'],
    ['in around 2 weeks', 'within_2_weeks'],
    ['in approximately 6 days', 'within_2_weeks'],
    ['in roughly 5 months', 'three_to_6_months'],
    ['in almost 2 years', 'later'],
    ['in nearly 4 months', 'three_to_6_months'],
    // "N units from now", "N units later"
    ['3 months from now', 'one_to_3_months'],
    ['about 3 months from now', 'one_to_3_months'],
    ['2 years from now', 'later'],
    ['10 days from now', 'within_2_weeks'],
    // "a year", "a month", "a week"
    ['in a year', 'later'],
    ['about a year from now', 'later'],
    ['around a year from now', 'later'],
    ['within a month', 'one_to_3_months'],
    ['in a week', 'within_2_weeks'],
    ['after a day', 'within_2_weeks'],
    // "a couple of", "a few"
    ['in a couple of weeks', 'within_2_weeks'],
    ['in a couple of months', 'one_to_3_months'],
    ['a couple of months from now', 'one_to_3_months'],
    ['in a few weeks', 'one_to_3_months'],
    ['in a few days', 'within_2_weeks'],
    ['after a few months', 'one_to_3_months'],
    ['in couple of weeks', 'within_2_weeks'],
    // Hinglish, Devanagari, Gurmukhi
    ['3 mahine mein', 'one_to_3_months'],
    ['lagbhag 2 mahine mein', 'one_to_3_months'],
    ['करीब 4 महीने में', 'three_to_6_months'],
    ['ਲਗਭਗ 2 ਮਹੀਨੇ ਵਿੱਚ', 'one_to_3_months'],
    ['saal bhar mein', 'later'],
    ['saal bhar baad lena hai', 'later'],
    ['साल भर में', 'later'],
    ['साल भर बाद', 'later'],
    ['ਸਾਲ ਭਰ ਬਾਅਦ', 'later'],
    ['mahine bhar mein', 'one_to_3_months'],
    ['महीने भर के अंदर', 'one_to_3_months'],
    ['hafte bhar mein', 'within_2_weeks'],
    ['छह महीने में', 'three_to_6_months'],
    ['ਛੇ ਮਹੀਨੇ ਵਿੱਚ', 'three_to_6_months'],
  ])('%s -> %s', (text, expected) => {
    expect(bucket(text)).toBe(expected);
  });

  it.each([
    ['in couple months', 'one_to_3_months'], // bare "couple" is 2
    ['in few weeks', 'one_to_3_months'], // bare "few" is 3
    ['in a  couple   of months', 'one_to_3_months'], // extra spaces between the words
    ['in a\nfew weeks', 'one_to_3_months'], // a line break between them
    ['हफ्ते भर में', 'within_2_weeks'],
    ['in lagbhag 2 mahine', 'one_to_3_months'], // the approximator sits between "in" and the number
    ['in लगभग 4 महीने', 'three_to_6_months'],
    ['in करीब 4 महीने', 'three_to_6_months'],
    ['in ਲਗਭਗ 2 ਮਹੀਨੇ', 'one_to_3_months'],
    ['in takriban 2 mahine', 'one_to_3_months'],
    ['in approx 3 months', 'one_to_3_months'],
    ['in nearly 4 months', 'three_to_6_months'],
  ])('%s -> %s', (text, expected) => {
    expect(bucket(text)).toBe(expected);
  });

  it('writes down where the bucket edges fall', () => {
    expect(bucket('in 2 weeks')).toBe('within_2_weeks'); // 14 days
    expect(bucket('in 3 weeks')).toBe('one_to_3_months'); // 21 days
    expect(bucket('in 3 months')).toBe('one_to_3_months'); // exactly 3 months: 90 days
    expect(bucket('in 4 months')).toBe('three_to_6_months'); // 120 days
    expect(bucket('in 6 months')).toBe('three_to_6_months'); // exactly 6 months: 180 days
    expect(bucket('in 7 months')).toBe('later'); // 210 days
    expect(bucket('in a year')).toBe('later'); // 365 days
    expect(bucket('in a few months')).toBe('one_to_3_months'); // "a few" is 3: 90 days
    expect(bucket('in a couple of weeks')).toBe('within_2_weeks'); // "a couple" is 2: 14 days
  });

  it('the quote is the words that decided it, approximator included', () => {
    expect(parseTimeline('Planning to purchase in about 3 months.', NOW).quote).toBe(
      'in about 3 months',
    );
    expect(parseTimeline('only in about a year from now.', NOW).quote).toBe(
      'in about a year from now',
    );
  });

  it('an approximator alone is not a time frame (it could be a past duration)', () => {
    for (const text of [
      'about a year',
      'around 3 months',
      'I looked for about a year',
      'it has been about 2 months',
      'lagbhag 2 saal purana ghar',
      'saal bhar barish hoti hai',
      'a year old flat',
      'I want a 2 bhk in a good area',
      'a day',
      'a few options',
      'a couple of questions',
    ]) {
      expect(bucket(text), text).toBe('unknown');
    }
  });

  it('browsing still cancels, and a concrete frame still wins, with the new patterns', () => {
    expect(bucket('just browsing, maybe in about a year')).toBe('later');
    expect(bucket('abhi sirf dekh raha hu, koi jaldi nahi')).toBe('unknown');
    expect(bucket('jaldi chahiye, in about 3 months shift hona hai')).toBe('one_to_3_months');
  });

  it('two disagreeing frames give unknown', () => {
    expect(bucket('in a couple of weeks or maybe in about a year')).toBe('unknown');
  });

  it('a negated frame is cancelled as before', () => {
    expect(bucket('not in about 3 months')).toBe('unknown');
  });
});
