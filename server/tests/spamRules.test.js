import { describe, it, expect } from 'vitest';
import { countUrls, evaluateSpam, SPAM_REASONS } from '../src/services/spamRules.js';

const ok = { message: 'I want a 2 BHK in Sector 70', phoneValid: true, hasEmail: false };
const run = (over) => evaluateSpam({ ...ok, ...over });

describe('evaluateSpam', () => {
  it('passes a normal enquiry, in any script', () => {
    expect(run({})).toEqual({ isSpam: false });
    expect(run({ message: 'मुझे 2 BHK चाहिए सेक्टर 70 में' })).toEqual({ isSpam: false });
    expect(run({ message: 'ਮੈਨੂੰ ਫਲੈਟ ਚਾਹੀਦਾ ਹੈ' })).toEqual({ isSpam: false });
    expect(run({ message: 'Bhai 2bhk dikhao budget 60 lakh' })).toEqual({ isSpam: false });
    expect(run({ message: '' })).toEqual({ isSpam: false });
  });

  it('flags a filled honeypot', () => {
    expect(run({ honeypotFilled: true })).toEqual({ isSpam: true, reason: 'honeypot' });
  });

  it('flags a too-fast submission', () => {
    expect(run({ tooFast: true })).toEqual({ isSpam: true, reason: 'too_fast' });
  });

  it('allows up to 2 URLs and flags 3 or more', () => {
    const two = 'see https://a.example/x and www.b.example';
    expect(run({ message: `Price? ${two}` })).toEqual({ isSpam: false });
    const three = `${two} http://c.example`;
    expect(run({ message: `Price? ${three}` })).toEqual({ isSpam: true, reason: 'too_many_urls' });
  });

  it.each([
    ['http://x.example', 1],
    ['www.shop.example/path?q=1', 1],
    ['visit cheap-deals.xyz now', 1],
    ['mail me at a@b.com', 1], // a bare domain still counts as a link
    ['no links here, just 2.5 lakh', 0],
    ['http://a.example http://b.example http://c.example', 3],
  ])('countUrls(%j) = %i', (text, n) => {
    expect(countUrls(text)).toBe(n);
  });

  it('flags a message that is only URLs (even one)', () => {
    expect(run({ message: 'https://spam.example' })).toEqual({ isSpam: true, reason: 'only_urls' });
    expect(run({ message: ' www.a.example , www.b.example ' })).toEqual({
      isSpam: true,
      reason: 'only_urls',
    });
  });

  it.each([['aaaaaaaa'], ['!!!!!!!!!!'], ['asdasdasdasd'], ['ha ha ha ha ha ha'], ['ਆਆਆਆਆਆ']])(
    'flags repeated characters: %j',
    (message) => {
      expect(run({ message })).toEqual({ isSpam: true, reason: 'repeated_characters' });
    },
  );

  it.each([['ok'], ['hello hello'], ['aaa'], ['1 2 3']])(
    'does not flag short or varied text: %j',
    (message) => {
      expect(run({ message }).isSpam).toBe(false);
    },
  );

  it('flags an invalid phone only when there is no email', () => {
    expect(run({ phoneValid: false })).toEqual({ isSpam: true, reason: 'invalid_phone' });
    expect(run({ phoneValid: false, hasEmail: true })).toEqual({ isSpam: false });
  });

  it('applies rules in a fixed order (first match wins)', () => {
    expect(run({ honeypotFilled: true, tooFast: true, phoneValid: false }).reason).toBe('honeypot');
    expect(run({ tooFast: true, phoneValid: false }).reason).toBe('too_fast');
  });

  it('only ever returns a documented reason', () => {
    const results = [
      run({ honeypotFilled: true }),
      run({ tooFast: true }),
      run({ message: 'http://a.example http://b.example http://c.example' }),
      run({ message: 'https://x.example' }),
      run({ message: 'aaaaaaaa' }),
      run({ phoneValid: false }),
    ];
    for (const r of results) expect(SPAM_REASONS).toContain(r.reason);
  });
});
