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
    ['2bhk 60 lakh'], // two numbers that are not a range: ambiguous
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
