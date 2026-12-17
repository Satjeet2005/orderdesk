import { describe, expect, it } from 'vitest';
import { needsAmountCheck, splitAmounts } from './replyText';

const amounts = (t: string) =>
  splitAmounts(t)
    .filter((p) => p.amount)
    .map((p) => p.text);

describe('splitAmounts', () => {
  it.each([
    ['Flats start at ₹55 lakh.', ['₹55 lakh']],
    ['Price is Rs. 45,00,000 only', ['Rs. 45,00,000']],
    ['around 1.2 crore', ['1.2 crore']],
    ['budget 60 lakh tak', ['60 lakh']],
    ['50k deposit', ['50k']],
    ['INR 25000 per month', ['INR 25000']],
    ['55 लाख से शुरू', ['55 लाख']],
    ['₹55 lakh and ₹60 lakh', ['₹55 lakh', '₹60 lakh']],
    ['2BHK in Sector 70, visit at 10am', []],
    ['Call us tomorrow', []],
    ['kakhi shirt', []],
  ])('%s', (text, expected) => {
    expect(amounts(text)).toEqual(expected);
  });

  it('the pieces always add up to the original text', () => {
    for (const t of ['', 'plain', '₹55 lakh', 'a ₹1 b 2 lakh c', 'x'.repeat(50)]) {
      expect(
        splitAmounts(t)
          .map((p) => p.text)
          .join(''),
      ).toBe(t);
    }
  });

  it('needsAmountCheck is true only for the unverified-amount flag', () => {
    expect(needsAmountCheck(['unverified_amount'])).toBe(true);
    expect(needsAmountCheck(['url_removed', 'unsupported_fact'])).toBe(false);
    expect(needsAmountCheck([])).toBe(false);
  });
});
