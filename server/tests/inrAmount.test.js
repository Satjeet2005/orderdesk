import { describe, it, expect } from 'vitest';
import { parseInrBudget, resolveBudget } from '../src/utils/inrAmount.js';

const rupees = (r) => r * 100; // helper: rupees -> paise
const LAKH = 100_000;
const CRORE = 10_000_000;

describe('parseInrBudget: single amounts', () => {
  it.each([
    ['60 lakh', rupees(60 * LAKH), rupees(60 * LAKH)],
    ['60L', rupees(60 * LAKH), rupees(60 * LAKH)],
    ['60 L', rupees(60 * LAKH), rupees(60 * LAKH)],
    ['60 lakhs', rupees(60 * LAKH), rupees(60 * LAKH)],
    ['60 lac', rupees(60 * LAKH), rupees(60 * LAKH)],
    ['1.2 cr', rupees(120 * LAKH), rupees(120 * LAKH)],
    ['1.2cr', rupees(120 * LAKH), rupees(120 * LAKH)],
    ['1.25 crore', rupees(125 * LAKH), rupees(125 * LAKH)],
    ['2 crores', rupees(2 * CRORE), rupees(2 * CRORE)],
    ['50k', rupees(50_000), rupees(50_000)],
    ['50K', rupees(50_000), rupees(50_000)],
    ['10 hazaar', rupees(10_000), rupees(10_000)],
    ['10 thousand', rupees(10_000), rupees(10_000)],
    ['₹45,00,000', rupees(4_500_000), rupees(4_500_000)],
    ['Rs. 45,00,000/-', rupees(4_500_000), rupees(4_500_000)],
    ['Rs 4500000', rupees(4_500_000), rupees(4_500_000)],
    ['45 lakh rupees', rupees(45 * LAKH), rupees(45 * LAKH)],
    ['₹1,50,000', rupees(150_000), rupees(150_000)],
    ['0.5 lakh', rupees(50_000), rupees(50_000)],
    ['  60   LAKH  ', rupees(60 * LAKH), rupees(60 * LAKH)],
  ])('%s', (text, min, max) => {
    expect(parseInrBudget(text)).toEqual({ minPaise: min, maxPaise: max });
  });

  it('avoids floating point drift (1.1 lakh, 2.3 crore)', () => {
    expect(parseInrBudget('1.1 lakh')).toEqual({ minPaise: 11_000_000, maxPaise: 11_000_000 });
    expect(parseInrBudget('2.3 crore')).toEqual({
      minPaise: 2_300_000_000,
      maxPaise: 2_300_000_000,
    });
    expect(Number.isInteger(parseInrBudget('1.1 lakh').minPaise)).toBe(true);
  });
});

describe('parseInrBudget: bounds and Hinglish', () => {
  it('"60 lakh tak" is an upper bound only (PRD acceptance example)', () => {
    expect(parseInrBudget('budget 60 lakh tak')).toEqual({
      minPaise: null,
      maxPaise: rupees(60 * LAKH),
    });
  });
  it.each(['up to 60 lakh', 'under 60 lakh', 'max 60L', 'not more than 60 lakh'])(
    'upper: %s',
    (t) => {
      expect(parseInrBudget(t)).toEqual({ minPaise: null, maxPaise: rupees(60 * LAKH) });
    },
  );
  it.each(['above 60 lakh', 'minimum 60L', '60 lakh+', 'at least 60 lakh'])('lower: %s', (t) => {
    expect(parseInrBudget(t)).toEqual({ minPaise: rupees(60 * LAKH), maxPaise: null });
  });
  it('a plain amount is both ends', () => {
    expect(parseInrBudget('budget hai 80 lakh')).toEqual({
      minPaise: rupees(80 * LAKH),
      maxPaise: rupees(80 * LAKH),
    });
  });
});

describe('parseInrBudget: ranges', () => {
  it.each([
    ['25-30 lakh', 25, 30],
    ['25 - 30 lakh', 25, 30],
    ['25–30 lakh', 25, 30], // en dash
    ['25 to 30 lakh', 25, 30],
    ['25 se 30 lakh', 25, 30],
    ['25 se 30 lakh tak', 25, 30],
    ['25 ya 30 lakh', 25, 30],
    ['30-25 lakh', 25, 30], // reversed is put right
  ])('%s', (text, lo, hi) => {
    expect(parseInrBudget(text)).toEqual({
      minPaise: rupees(lo * LAKH),
      maxPaise: rupees(hi * LAKH),
    });
  });
  it('a unit on each end is respected', () => {
    expect(parseInrBudget('50k-1 lakh')).toEqual({
      minPaise: rupees(50_000),
      maxPaise: rupees(LAKH),
    });
    expect(parseInrBudget('80 lakh to 1.2 crore')).toEqual({
      minPaise: rupees(80 * LAKH),
      maxPaise: rupees(120 * LAKH),
    });
  });
  it('plain rupee ranges with Indian grouping', () => {
    expect(parseInrBudget('₹45,00,000 - ₹60,00,000')).toEqual({
      minPaise: rupees(4_500_000),
      maxPaise: rupees(6_000_000),
    });
  });
});

describe('parseInrBudget: compound amounts and other scripts', () => {
  it('adds falling units ("1 crore 25 lakh", "1 lakh 20 hazaar")', () => {
    expect(parseInrBudget('1 crore 25 lakh')).toEqual({
      minPaise: rupees(CRORE + 25 * LAKH),
      maxPaise: rupees(CRORE + 25 * LAKH),
    });
    expect(parseInrBudget('1 lakh 20 hazaar')).toEqual({
      minPaise: rupees(120_000),
      maxPaise: rupees(120_000),
    });
  });
  it('does not add rising units ("20 hazaar 1 lakh" is not a sum)', () => {
    expect(parseInrBudget('20 hazaar 1 lakh')).toBeNull();
  });
  it('Devanagari: units, digits and "tak"', () => {
    expect(parseInrBudget('60 लाख')).toEqual({
      minPaise: rupees(60 * LAKH),
      maxPaise: rupees(60 * LAKH),
    });
    expect(parseInrBudget('६० लाख तक')).toEqual({ minPaise: null, maxPaise: rupees(60 * LAKH) });
    expect(parseInrBudget('1.5 करोड़')).toEqual({
      minPaise: rupees(150 * LAKH),
      maxPaise: rupees(150 * LAKH),
    });
    expect(parseInrBudget('10 हज़ार')).toEqual({
      minPaise: rupees(10_000),
      maxPaise: rupees(10_000),
    });
  });
  it('Gurmukhi: units, digits and "ਤੱਕ"', () => {
    expect(parseInrBudget('60 ਲੱਖ')).toEqual({
      minPaise: rupees(60 * LAKH),
      maxPaise: rupees(60 * LAKH),
    });
    expect(parseInrBudget('੬੦ ਲੱਖ ਤੱਕ')).toEqual({ minPaise: null, maxPaise: rupees(60 * LAKH) });
    expect(parseInrBudget('2 ਕਰੋੜ')).toEqual({
      minPaise: rupees(2 * CRORE),
      maxPaise: rupees(2 * CRORE),
    });
    expect(parseInrBudget('5 ਹਜ਼ਾਰ')).toEqual({ minPaise: rupees(5_000), maxPaise: rupees(5_000) });
  });
  it('a decomposed (NFD-style) Devanagari unit still matches', () => {
    expect(parseInrBudget('1 करोड़'.normalize('NFD'))).toEqual({
      minPaise: rupees(CRORE),
      maxPaise: rupees(CRORE),
    });
  });
});

describe('parseInrBudget: dropped values', () => {
  it.each([
    [''],
    ['   '],
    ['flexible'],
    ['not decided'],
    ['0'],
    ['0 lakh'],
    ['501 crore'], // above 500 crore
    ['9999999 crore'],
    ['50'], // bare number below 100: a forgotten unit, not ₹50
    ['10 20 30'],
    ['60 lakhfoo'], // unit runs into more letters
    ['x'.repeat(300)],
    [null],
    [undefined],
    [60],
    [{}],
  ])('%j -> null', (text) => {
    expect(parseInrBudget(text)).toBeNull();
  });

  it('exactly 500 crore is kept, one rupee over is dropped', () => {
    expect(parseInrBudget('500 crore')).not.toBeNull();
    expect(parseInrBudget('50000000001')).toBeNull();
  });
  it('a range with one implausible end is dropped as a whole', () => {
    expect(parseInrBudget('25 - 900 crore')).toBeNull();
  });
});

describe('resolveBudget: the deterministic parse wins', () => {
  it('uses the parse and flags a disagreement', () => {
    const r = resolveBudget({ text: '60 lakh tak', modelMinPaise: 1, modelMaxPaise: 50_000_000 });
    expect(r).toEqual({
      minPaise: null,
      maxPaise: rupees(60 * LAKH),
      source: 'parsed',
      disagreed: true,
    });
  });
  it('no disagreement when the model matches', () => {
    const r = resolveBudget({
      text: '60 lakh tak',
      modelMinPaise: null,
      modelMaxPaise: rupees(60 * LAKH),
    });
    expect(r).toMatchObject({ source: 'parsed', disagreed: false });
  });
  it('falls back to sane model numbers when the text does not parse', () => {
    const r = resolveBudget({
      text: 'flexible',
      modelMinPaise: 5_000_000,
      modelMaxPaise: 9_000_000,
    });
    expect(r).toEqual({
      minPaise: 5_000_000,
      maxPaise: 9_000_000,
      source: 'model',
      disagreed: false,
    });
    expect(resolveBudget({ modelMaxPaise: 9_000_000 })).toMatchObject({
      source: 'model',
      maxPaise: 9_000_000,
    });
  });
  it('rejects model numbers that are not positive safe integers, are huge, or are inverted', () => {
    for (const bad of [
      { modelMinPaise: -5, modelMaxPaise: null },
      { modelMinPaise: 1.5, modelMaxPaise: null },
      { modelMinPaise: null, modelMaxPaise: 10 ** 15 },
      { modelMinPaise: '5000', modelMaxPaise: null },
      { modelMinPaise: 9_000_000, modelMaxPaise: 5_000_000 },
    ]) {
      expect(resolveBudget({ text: '', ...bad })).toEqual({
        minPaise: null,
        maxPaise: null,
        source: 'none',
        disagreed: false,
      });
    }
  });
  it('nothing at all is none', () => {
    expect(resolveBudget({})).toMatchObject({ source: 'none', minPaise: null, maxPaise: null });
  });
});

describe('parseInrBudget: numbers that are not money are masked first', () => {
  const sixty = { minPaise: 6_000_000_00, maxPaise: 6_000_000_00 };
  const sixtyMax = { minPaise: null, maxPaise: 6_000_000_00 };

  it.each([
    // BHK / RK counts
    ['2bhk 60 lakh', sixty],
    ['2 BHK 60 lakh', sixty],
    ['3bhk flat, budget 60 lakh', sixty],
    ['60 lakh for 2bhk', sixty],
    ['1rk 60 lakh', sixty],
    ['2 bedroom 60 lakh', sixty],
    ['2bhk budget 60 lakh tak', sixtyMax],
    // sizes
    ['1200 sqft 60 lakh', sixty],
    ['1200 sq ft, 60 lakh', sixty],
    ['1200 sq. ft. 60 lakh', sixty],
    ['150 sq yd 60 lakh', sixty],
    ['200 gaj 60 lakh', sixty],
    ['10 marla 60 lakh', sixty],
    ['2 kanal 60 lakh', sixty],
    ['60 lakh 1200 sqft', sixty],
    ['2bhk 1200 sqft 60 lakh tak', sixtyMax],
    // locations
    ['sector 70 mein 60 lakh', sixty],
    ['sector-70 60 lakh', sixty],
    ['phase 7 mohali budget 60 lakh', sixty],
    ['plot 123 60 lakh', sixty],
    ['plot no. 123, 60 lakh', sixty],
    ['block c 12 60 lakh', sixty],
    ['floor 3 60 lakh', sixty],
    ['3rd floor 60 lakh', sixty],
    ['sector 70, phase 7, 2bhk, 60 lakh tak', sixtyMax],
    // years
    ['2026 mein 60 lakh', sixty],
    ['possession 2027, budget 60 lakh', sixty],
    ['2026-27 60 lakh', sixty],
    // Devanagari
    ['2 बीएचके 60 लाख तक', sixtyMax],
    ['२ बीएचके ६० लाख', sixty],
    ['1200 वर्ग फुट 60 लाख', sixty],
    ['200 गज 60 लाख', sixty],
    ['सेक्टर 70 में 60 लाख', sixty],
    ['प्लॉट 123, 60 लाख', sixty],
    ['2026 में 60 लाख', sixty],
    // Gurmukhi
    ['2 ਬੀਐਚਕੇ 60 ਲੱਖ ਤੱਕ', sixtyMax],
    ['200 ਗਜ ਦਾ ਪਲਾਟ 60 ਲੱਖ', sixty],
    ['ਸੈਕਟਰ 70 ਵਿੱਚ 60 ਲੱਖ', sixty],
    ['10 ਮਰਲਾ 60 ਲੱਖ', sixty],
    ['1200 ਵਰਗ ਫੁੱਟ 60 ਲੱਖ', sixty],
    ['ਪਲਾਟ 123, 60 ਲੱਖ', sixty],
    ['2026 ਵਿੱਚ 60 ਲੱਖ', sixty],
  ])('%s', (text, expected) => {
    expect(parseInrBudget(text)).toEqual(expected);
  });

  it('a number directly followed by a budget unit is never masked ("plot 50 lakh")', () => {
    expect(parseInrBudget('plot 50 lakh')).toEqual({
      minPaise: 5_000_000_00,
      maxPaise: 5_000_000_00,
    });
    expect(parseInrBudget('sector 70 plot 50 lakh')).toEqual({
      minPaise: 5_000_000_00,
      maxPaise: 5_000_000_00,
    });
    expect(parseInrBudget('flat 2 crore')).toEqual({
      minPaise: 200_000_000_0,
      maxPaise: 200_000_000_0,
    });
    expect(parseInrBudget('2026 lakh')).toEqual({
      minPaise: 2026 * 100_000_00,
      maxPaise: 2026 * 100_000_00,
    });
  });

  it('money written with a currency mark is not mistaken for a year', () => {
    expect(parseInrBudget('₹2026')).toEqual({ minPaise: 202_600, maxPaise: 202_600 });
    expect(parseInrBudget('Rs 2026')).toEqual({ minPaise: 202_600, maxPaise: 202_600 });
  });

  it('a range still works next to masked numbers', () => {
    expect(parseInrBudget('2bhk sector 70 50-60 lakh')).toEqual({
      minPaise: 5_000_000_00,
      maxPaise: 6_000_000_00,
    });
  });

  it.each([
    ['2bhk'],
    ['sector 70'],
    ['1200 sqft'],
    ['2026'],
    ['2bhk sector 70 1200 sqft 2026'],
    ['2 बीएचके सेक्टर 70'],
    ['2 ਬੀਐਚਕੇ ਸੈਕਟਰ 70'],
    ['2bhk 60 lakh 80 lakh'], // two money amounts and no joiner: still ambiguous
    ['2bhk 60 lakh 1200'], // a stray unmasked number remains
    ['60 lakh 45'], // so does this one
  ])('still null when nothing, or more than one thing, is left: %s', (text) => {
    expect(parseInrBudget(text)).toBeNull();
  });
});
