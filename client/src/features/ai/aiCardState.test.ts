import { describe, expect, it } from 'vitest';
import { makeDetail } from '../../test/leadFixtures';
import { aiCardState, extractedRows } from './aiCardState';

const ai = (over: Record<string, unknown>) => ({ ...makeDetail().ai, ...over }) as never;

describe('aiCardState', () => {
  it.each([
    [{ status: 'pending', model: null, score: null }, 'pending'],
    [{ status: 'done', model: 'gemini-3.5-flash-lite' }, 'done'],
    [{ status: 'done', model: 'seed', score: 80 }, 'seed'],
    [{ status: 'failed', error: 'budget_exhausted', model: null }, 'unavailable:budget'],
    [{ status: 'failed', error: 'invalid_output', model: null }, 'unavailable:failed'],
    [{ status: 'failed', error: null, model: null }, 'unavailable:failed'],
    [{ status: 'skipped', error: 'not_configured', model: null }, 'unavailable:not_configured'],
    [{ status: 'skipped', error: 'ai_not_enabled', model: null }, 'unavailable:not_enabled'],
    [{ status: 'skipped', error: null, isSpam: true, model: null }, 'unavailable:spam'],
    [{ status: 'skipped', error: null, isSpam: false, model: null }, 'unavailable:unknown'],
    [{ status: 'nonsense', model: null }, 'unavailable:unknown'],
  ])('%j -> %s', (over, expected) => {
    const s = aiCardState(ai(over));
    expect(s.kind === 'unavailable' ? `unavailable:${s.reason}` : s.kind).toBe(expected);
  });
});

describe('extractedRows', () => {
  it('shows kept values with their words, and no quote where there is none', () => {
    const rows = extractedRows(
      ai({
        extracted: {
          intent: 'buy',
          timeline: 'one_to_3_months',
          budgetMinPaise: null,
          budgetMaxPaise: 6_000_000_00,
          locations: ['Sector 70'],
          requirement: null,
        },
        evidence: {
          intent: 'chahiye',
          timeline: 'agle mahine',
          budget: '60 lakh tak',
          location: '',
        },
      }),
    );
    expect(rows.map((r) => [r.key, r.value, r.quote])).toEqual([
      ['intent', 'Wants to buy', 'chahiye'],
      ['timeline', 'In 1 to 3 months', 'agle mahine'],
      ['budget', 'Up to ₹60 lakh', '60 lakh tak'],
      ['location', 'Sector 70', ''],
    ]);
  });

  it('budget wording for ranges, lower bounds, crore and small amounts', () => {
    const budget = (min: number | null, max: number | null) =>
      extractedRows(ai({ extracted: { budgetMinPaise: min, budgetMaxPaise: max } }))[0]?.value;
    expect(budget(25_00_000_00, 30_00_000_00)).toBe('₹25 lakh to ₹30 lakh');
    expect(budget(50_00_000_00, null)).toBe('From ₹50 lakh');
    expect(budget(null, 1_20_00_000_00)).toBe('Up to ₹1.2 crore');
    expect(budget(null, 45_000_00)).toBe('Up to ₹45,000');
    expect(budget(60_00_000_00, 60_00_000_00)).toBe('₹60 lakh');
    expect(budget(null, null)).toBeUndefined();
  });

  it('nothing extracted, or odd values, gives no rows and never throws', () => {
    expect(extractedRows(ai({ extracted: null, evidence: null }))).toEqual([]);
    expect(
      extractedRows(
        ai({ extracted: { intent: 'other', timeline: 'unknown', locations: [1, null] } }),
      ),
    ).toEqual([]);
  });
});
