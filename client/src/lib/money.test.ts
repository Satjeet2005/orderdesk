import { describe, expect, it } from 'vitest';
import { parseRupeesToPaise } from './formatters';

describe('parseRupeesToPaise', () => {
  it('turns what people type into integer paise', () => {
    const p = (s: string) => parseRupeesToPaise(s);
    expect(p('50000')).toEqual({ ok: true, paise: 5_000_000 });
    expect(p('50,000')).toEqual({ ok: true, paise: 5_000_000 });
    expect(p('₹ 1,50,000.50')).toEqual({ ok: true, paise: 15_000_050 });
    expect(p('10.5')).toEqual({ ok: true, paise: 1050 });
    expect(p('0.07')).toEqual({ ok: true, paise: 7 });
    expect(p('0')).toEqual({ ok: true, paise: 0 });
    expect(p('1000000000')).toEqual({ ok: true, paise: 100_000_000_000 });
  });
  it('has no float drift (0.1 + 0.2 style)', () => {
    expect(parseRupeesToPaise('1.15')).toEqual({ ok: true, paise: 115 });
    expect(parseRupeesToPaise('4.35')).toEqual({ ok: true, paise: 435 });
  });
  it('rejects empty, signs, letters, extra decimals and absurd sizes with a message', () => {
    for (const bad of [
      '',
      '  ',
      '-5',
      '+5',
      'abc',
      '12abc',
      '1.234',
      '1..2',
      '1e5',
      '1,2,3x',
      '1000000001',
      '99999999999999999999',
    ]) {
      const r = parseRupeesToPaise(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(5);
    }
  });
});
