import { describe, expect, it } from 'vitest';
import { formatPaise } from './formatters';

describe('formatPaise', () => {
  it('formats paise as rupees with two decimals', () => {
    expect(formatPaise(24900)).toBe('₹249.00');
    expect(formatPaise(0)).toBe('₹0.00');
    expect(formatPaise(5)).toBe('₹0.05');
    expect(formatPaise(99)).toBe('₹0.99');
    expect(formatPaise(100)).toBe('₹1.00');
    expect(formatPaise(12345)).toBe('₹123.45');
  });

  it('uses Indian digit grouping (lakh and crore)', () => {
    expect(formatPaise(100000)).toBe('₹1,000.00');
    expect(formatPaise(10000000)).toBe('₹1,00,000.00');
    expect(formatPaise(123456789)).toBe('₹12,34,567.89');
    expect(formatPaise(1000000000)).toBe('₹1,00,00,000.00');
  });

  it('puts the minus sign before the symbol for negative amounts', () => {
    expect(formatPaise(-24900)).toBe('-₹249.00');
    expect(formatPaise(-5)).toBe('-₹0.05');
  });

  it('has no floating point drift on awkward values', () => {
    expect(formatPaise(1)).toBe('₹0.01');
    expect(formatPaise(110)).toBe('₹1.10');
    expect(formatPaise(29999)).toBe('₹299.99');
  });

  it('rejects anything that is not an integer number of paise', () => {
    for (const bad of [249.5, Number.NaN, Infinity, 1e21]) {
      expect(() => formatPaise(bad)).toThrow(RangeError);
    }
  });
});
