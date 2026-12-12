import { describe, it, expect } from 'vitest';
import { generateTempPassword } from '../src/utils/tempPassword.js';
import { changePasswordBody } from '../src/validators/authSchemas.js';

describe('generateTempPassword', () => {
  const samples = Array.from({ length: 300 }, () => generateTempPassword());

  it('is at least 12 characters (16 by default)', () => {
    for (const p of samples) expect(p).toHaveLength(16);
    expect(generateTempPassword(12)).toHaveLength(12);
    expect(() => generateTempPassword(11)).toThrow(/at least 12/);
  });

  it('always satisfies the password rules (letter, number, under bcrypt’s 72 bytes)', () => {
    for (const p of samples) {
      const parsed = changePasswordBody.safeParse({ currentPassword: 'x', newPassword: p });
      expect(parsed.success, p).toBe(true);
    }
  });

  it('uses no look-alike characters and only letters and digits', () => {
    for (const p of samples) expect(p).toMatch(/^[A-HJ-NP-Za-km-z2-9]+$/);
  });

  it('does not repeat (random, not derived from anything)', () => {
    expect(new Set(samples).size).toBe(samples.length);
  });

  it('draws from the whole alphabet (no obvious bias)', () => {
    const seen = new Set(samples.join(''));
    expect(seen.size).toBeGreaterThan(55); // 56 possible characters
  });
});
