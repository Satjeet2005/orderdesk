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
    ['A root canal costs 3000 rupees.', ['3000 rupees']],
    ['Kimat 3000 rupaye hai', ['3000 rupaye']],
    ['कीमत 3000 रुपये है', ['3000 रुपये']],
    ['ਕੀਮਤ 3000 ਰੁਪਏ ਹੈ', ['3000 ਰੁਪਏ']],
    ['ਕੀਮਤ 60 ਲੱਖ ਹੈ', ['60 ਲੱਖ']],
    ['कीमत ५५ लाख है', ['५५ लाख']],
    // the server sends NFC text: ड़ and ज़ arrive decomposed, and must still match
    [
      '1 \u0915\u0930\u094B\u095C'.normalize('NFC'),
      ['1 \u0915\u0930\u094B\u095C'.normalize('NFC')],
    ],
    [
      '5 \u0939\u095B\u093E\u0930'.normalize('NFC'),
      ['5 \u0939\u095B\u093E\u0930'.normalize('NFC')],
    ],
    [
      '5 \u0A39\u0A5B\u0A3E\u0A30'.normalize('NFC'),
      ['5 \u0A39\u0A5B\u0A3E\u0A30'.normalize('NFC')],
    ],
    ['open 10am to 6pm, 5km away, 10 kids', []],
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
