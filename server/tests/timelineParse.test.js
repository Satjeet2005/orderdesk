import { describe, it, expect } from 'vitest';
import { bucketForDays, parseTimeline, timelineBucket } from '../src/utils/timelineParse.js';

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
