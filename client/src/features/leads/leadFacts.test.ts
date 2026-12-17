import { describe, it, expect } from 'vitest';
import { factsLine } from './leadFacts';
import type { LeadFacts } from './types';

const f = (over: Partial<LeadFacts>): LeadFacts => ({
  budgetMinPaise: null,
  budgetMaxPaise: null,
  location: null,
  requirement: null,
  ...over,
});
const LAKH = 100_000 * 100;
const CRORE = 10_000_000 * 100;

describe('factsLine', () => {
  it('is null with nothing to show', () => {
    expect(factsLine(null)).toBeNull();
    expect(factsLine(undefined)).toBeNull();
    expect(factsLine(f({}))).toBeNull();
  });

  it('joins budget, place and requirement in that order, with a spoken version', () => {
    const line = factsLine(
      f({ budgetMaxPaise: 60 * LAKH, location: 'Sector 70', requirement: '3 BHK' }),
    );
    expect(line).toEqual({
      short: '₹60L max · Sector 70 · 3BHK',
      spoken: 'Budget up to ₹60 lakh, Sector 70, 3 BHK',
    });
  });

  it('shows only what is there', () => {
    expect(factsLine(f({ location: 'Phase 8' }))?.short).toBe('Phase 8');
    expect(factsLine(f({ requirement: 'Dental implant' }))?.short).toBe('Dental implant');
    expect(factsLine(f({ budgetMaxPaise: 25 * LAKH, requirement: '2 BHK flat' }))?.short).toBe(
      '₹25L max · 2BHK flat',
    );
  });

  it.each([
    [{ budgetMaxPaise: 120 * LAKH }, '₹1.2Cr max', 'Budget up to ₹1.2 crore'],
    [{ budgetMaxPaise: CRORE }, '₹1Cr max', 'Budget up to ₹1 crore'],
    [{ budgetMaxPaise: 2 * CRORE }, '₹2Cr max', 'Budget up to ₹2 crore'],
    [{ budgetMaxPaise: 25_000 * 100 }, '₹25,000 max', 'Budget up to ₹25,000'],
    [{ budgetMaxPaise: 12.5 * LAKH }, '₹12.5L max', 'Budget up to ₹12.5 lakh'],
    [
      { budgetMinPaise: 50 * LAKH, budgetMaxPaise: 60 * LAKH },
      '₹50L–60L',
      'Budget ₹50 lakh to ₹60 lakh',
    ],
    [{ budgetMinPaise: 50 * LAKH }, '₹50L+', 'Budget from ₹50 lakh'],
    [{ budgetMinPaise: 50 * LAKH, budgetMaxPaise: 50 * LAKH }, '₹50L', 'Budget ₹50 lakh'],
    [{ budgetMaxPaise: 99_999 * 100 }, '₹99,999 max', 'Budget up to ₹99,999'],
    [{ budgetMaxPaise: 100_000 * 100 }, '₹1L max', 'Budget up to ₹1 lakh'],
  ])('formats the budget %j as %s', (over, short, spoken) => {
    const line = factsLine(f(over));
    expect(line?.short).toBe(short);
    expect(line?.spoken).toBe(spoken);
  });

  it('never rounds an amount away: no "₹0L", no cut digits', () => {
    for (const rupees of [1, 999, 54_321, 123_456, 9_999_999]) {
      const line = factsLine(f({ budgetMaxPaise: rupees * 100 }));
      expect(line?.short).not.toMatch(/₹0/);
      expect(line?.short).toMatch(/^₹[\d.,]+(L|Cr)? max$/);
    }
  });
});
