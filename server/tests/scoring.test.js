import { describe, it, expect } from 'vitest';
import { scoreLead, urgencyFor, matchesServiceArea } from '../src/services/ai/scoring.js';

const business = { city: 'Mohali', serviceAreas: ['Sector 70', 'Zirakpur', 'Kharar'] };
const score = (input) => scoreLead({ business, contact: {}, isSpam: false, ...input });

describe('each rule on its own (PRD 11.2)', () => {
  it.each([
    ['buy', 25],
    ['rent', 25],
    ['sell', 25],
    ['book', 25],
    ['enquire', 10],
    ['other', 0],
    [undefined, 0],
  ])('intent %s -> %i', (intent, pts) => {
    expect(score({ extracted: { intent } }).score).toBe(pts);
  });

  it.each([
    ['within_2_weeks', 30],
    ['one_to_3_months', 20],
    ['three_to_6_months', 10],
    ['immediate', 30],
    ['within_3_months', 20],
    ['later', 5],
    ['unknown', 0],
    [undefined, 0],
  ])('timeline %s -> %i', (timeline, pts) => {
    expect(score({ extracted: { timeline } }).score).toBe(pts);
  });

  it('a budget is +15, from either end, but not zero or junk', () => {
    expect(score({ extracted: { budgetMaxPaise: 6_000_000_00 } }).score).toBe(15);
    expect(score({ extracted: { budgetMinPaise: 5_000_000_00 } }).score).toBe(15);
    expect(score({ extracted: { budgetMinPaise: 0, budgetMaxPaise: null } }).score).toBe(0);
    expect(score({ extracted: { budgetMaxPaise: '600' } }).score).toBe(0);
    expect(score({ extracted: { budgetMaxPaise: 1.5 } }).score).toBe(0);
  });

  it('a location in the business city or service areas is +10', () => {
    expect(score({ extracted: { locations: ['Sector 70'] } }).score).toBe(10);
    expect(score({ extracted: { locations: ['mohali'] } }).score).toBe(10);
    expect(score({ extracted: { locations: ['Delhi'] } }).score).toBe(0);
  });

  it('a valid phone is +10 and an email is +5', () => {
    expect(score({ contact: { phone: '+919876543210' } }).score).toBe(10);
    expect(score({ contact: { email: 'a@b.in' } }).score).toBe(5);
    expect(score({ contact: { phone: '98765', phoneRaw: '98765' } }).score).toBe(0);
    expect(score({ contact: { phone: null, email: '  ' } }).score).toBe(0);
  });

  it('a specific requirement is +5 (property type other than "other", bedrooms, treatment, course)', () => {
    expect(score({ extracted: { propertyType: 'flat' } }).score).toBe(5);
    expect(score({ extracted: { bedrooms: 2 } }).score).toBe(5);
    expect(score({ extracted: { bedrooms: 0 } }).score).toBe(5);
    expect(score({ extracted: { treatment: 'braces' } }).score).toBe(5);
    expect(score({ extracted: { course: 'NEET' } }).score).toBe(5);
    expect(score({ extracted: { propertyType: 'other' } }).score).toBe(0);
    expect(score({ extracted: { requirement: 'something nice' } }).score).toBe(0);
    expect(score({ extracted: { treatment: '   ' } }).score).toBe(0);
  });
});

describe('totals, bands and reasons', () => {
  const everything = {
    extracted: {
      intent: 'buy',
      timeline: 'immediate',
      budgetMaxPaise: 6_000_000_00,
      locations: ['Sector 70'],
      propertyType: 'flat',
      bedrooms: 2,
    },
    contact: { phone: '+919876543210', email: 'a@b.in' },
  };

  it('the full house is exactly 100, hot, with one reason per rule', () => {
    const r = score(everything);
    expect(r.score).toBe(100);
    expect(r.urgency).toBe('hot');
    expect(r.reasons).toEqual([
      'Lead wants to buy (+25)',
      'Lead needs it immediately (+30)',
      'A budget was given (+15)',
      'Location is in the business area (+10)',
      'Valid phone number (+10)',
      'Email given (+5)',
      'Specific requirement stated (+5)',
    ]);
  });

  it('reasons add up to the score', () => {
    const r = score({
      extracted: { intent: 'enquire', timeline: 'later', locations: ['kharar'] },
      contact: { phone: '+919876543210' },
    });
    const sum = r.reasons.reduce((s, t) => s + Number(/\(\+(\d+)\)$/.exec(t)[1]), 0);
    expect(sum).toBe(r.score);
    expect(r.score).toBe(10 + 5 + 10 + 10);
  });

  it('the PRD example: Hinglish "60 lakh tak, jaldi" with a phone is hot only with enough rules', () => {
    // buy 25 + immediate 30 + budget 15 + phone 10 = 80
    const r = score({
      extracted: { intent: 'buy', timeline: 'immediate', budgetMaxPaise: 6_000_000_00 },
      contact: { phone: '+919876543210' },
    });
    expect(r).toMatchObject({ score: 80, urgency: 'hot' });
  });

  it.each([
    [0, 'cold'],
    [39, 'cold'],
    [40, 'warm'],
    [69, 'warm'],
    [70, 'hot'],
    [100, 'hot'],
  ])('urgencyFor(%i) is %s (band edges)', (n, band) => {
    expect(urgencyFor(n)).toBe(band);
  });

  it('lands exactly on 69 -> warm and 70 -> hot with real rules', () => {
    // 25 + 30 + 10 (phone) = 65, + 5 email = 70
    const base = {
      extracted: { intent: 'buy', timeline: 'immediate' },
      contact: { phone: '+919876543210' },
    };
    expect(score(base)).toMatchObject({ score: 65, urgency: 'warm' });
    expect(score({ ...base, contact: { ...base.contact, email: 'a@b.in' } })).toMatchObject({
      score: 70,
      urgency: 'hot',
    });
  });

  it('nothing known is 0 and cold with no reasons', () => {
    expect(scoreLead({})).toEqual({ score: 0, urgency: 'cold', reasons: [] });
    expect(scoreLead({ extracted: null, contact: null, business: null })).toEqual({
      score: 0,
      urgency: 'cold',
      reasons: [],
    });
  });
});

describe('spam is always 0, whatever else is true', () => {
  it('ignores every other signal', () => {
    const r = score({
      isSpam: true,
      extracted: { intent: 'buy', timeline: 'immediate', budgetMaxPaise: 9_000_000_00 },
      contact: { phone: '+919876543210', email: 'a@b.in' },
    });
    expect(r).toEqual({ score: 0, urgency: 'cold', reasons: ['Marked as spam, score is 0'] });
  });
});

describe('matchesServiceArea', () => {
  const b = { city: 'Mohali', serviceAreas: ['Sector 70', 'Phase 8'] };
  it('is case, accent, punctuation and spacing insensitive', () => {
    expect(matchesServiceArea(['SECTOR-70'], b)).toBe(true);
    expect(matchesServiceArea(['  sector   70 '], b)).toBe(true);
    expect(matchesServiceArea(['Mōhali'], b)).toBe(true);
  });
  it('matches a longer or shorter phrase on whole words', () => {
    expect(matchesServiceArea(['Sector 70, Mohali'], b)).toBe(true);
    expect(matchesServiceArea(['near Phase 8 market'], b)).toBe(true);
  });
  it('does not match part of a word, too-short text or other places', () => {
    expect(matchesServiceArea(['Mohalis'], b)).toBe(false);
    expect(matchesServiceArea(['70'], b)).toBe(false);
    expect(matchesServiceArea(['Sector 7'], b)).toBe(false);
    expect(matchesServiceArea(['Chandigarh'], b)).toBe(false);
  });
  it('is false without locations or without a business area', () => {
    expect(matchesServiceArea([], b)).toBe(false);
    expect(matchesServiceArea(undefined, b)).toBe(false);
    expect(matchesServiceArea(['Mohali'], {})).toBe(false);
    expect(matchesServiceArea(['Mohali'], { city: 'Mo' })).toBe(false);
    expect(matchesServiceArea([42, null], b)).toBe(false);
  });
  it('keeps Devanagari place names intact (vowel signs are not stripped)', () => {
    const hi = { city: 'मोहाली', serviceAreas: [] };
    expect(matchesServiceArea(['मोहाली'], hi)).toBe(true);
    expect(matchesServiceArea(['मोहल'], hi)).toBe(false);
  });
});
