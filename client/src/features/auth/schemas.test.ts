import { describe, expect, it } from 'vitest';
import { changePasswordSchema, loginSchema, registerSchema } from './schemas';

const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((i) => i.message) ?? [];

describe('registerSchema (mirrors the server)', () => {
  const valid = {
    name: 'Asha Rao',
    agencyName: 'Rao Marketing',
    email: 'asha@example.com',
    password: 'Passw0rd123',
  };

  it('accepts a valid registration', () => {
    expect(registerSchema.safeParse(valid).success).toBe(true);
  });

  it('name must be 2 to 60 characters after trimming', () => {
    expect(registerSchema.safeParse({ ...valid, name: 'A' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...valid, name: '  A  ' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...valid, name: 'Ab' }).success).toBe(true);
    expect(registerSchema.safeParse({ ...valid, name: 'a'.repeat(60) }).success).toBe(true);
    expect(registerSchema.safeParse({ ...valid, name: 'a'.repeat(61) }).success).toBe(false);
  });

  it('email is trimmed, lowercased and must be valid', () => {
    const ok = registerSchema.parse({ ...valid, email: '  Asha@Example.COM  ' });
    expect(ok.email).toBe('asha@example.com');
    for (const email of ['', 'asha', 'asha@', '@example.com', 'a b@example.com']) {
      expect(registerSchema.safeParse({ ...valid, email }).success, email).toBe(false);
    }
  });

  it('password needs 8+ characters, a letter and a number', () => {
    const check = (password: string) => registerSchema.safeParse({ ...valid, password });
    expect(check('abc1234').success).toBe(false); // 7 chars
    expect(check('abcd1234').success).toBe(true); // exactly 8
    expect(messages(check('abcdefgh'))).toEqual(['Password must contain a number']);
    expect(messages(check('12345678'))).toEqual(['Password must contain a letter']);
    expect(check('').success).toBe(false);
  });

  it('password is capped at 72 bytes (bcrypt limit), counting multi-byte characters', () => {
    expect(registerSchema.safeParse({ ...valid, password: 'a1'.repeat(36) }).success).toBe(true); // 72
    expect(registerSchema.safeParse({ ...valid, password: 'a1'.repeat(36) + 'x' }).success).toBe(
      false,
    );
    expect(registerSchema.safeParse({ ...valid, password: 'é1'.repeat(30) }).success).toBe(false); // 90 bytes
  });

  it('does not trim passwords', () => {
    expect(registerSchema.parse({ ...valid, password: ' abcd1234 ' }).password).toBe(' abcd1234 ');
  });
});

describe('loginSchema', () => {
  it('requires an email and a password but applies no strength rules', () => {
    expect(loginSchema.safeParse({ email: 'a@b.co', password: 'x' }).success).toBe(true);
    expect(loginSchema.safeParse({ email: '', password: 'x' }).success).toBe(false);
    expect(loginSchema.safeParse({ email: 'a@b.co', password: '' }).success).toBe(false);
    expect(loginSchema.parse({ email: ' A@B.co ', password: 'x' }).email).toBe('a@b.co');
  });
});

describe('registerSchema: agency name', () => {
  const valid = {
    name: 'Asha Rao',
    agencyName: 'Rao Marketing',
    email: 'asha@example.com',
    password: 'Passw0rd123',
  };

  it('is required and limited to 2 to 80 characters (trimmed)', () => {
    expect(registerSchema.safeParse({ ...valid, agencyName: '' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...valid, agencyName: ' A ' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...valid, agencyName: 'a'.repeat(80) }).success).toBe(true);
    expect(registerSchema.safeParse({ ...valid, agencyName: 'a'.repeat(81) }).success).toBe(false);
  });
});

describe('changePasswordSchema', () => {
  const valid = { currentPassword: 'Temp-pass-123', newPassword: 'Passw0rd123' };

  it('accepts a valid change', () => {
    expect(changePasswordSchema.safeParse(valid).success).toBe(true);
  });

  it('requires the current password and applies the registration rules to the new one', () => {
    expect(changePasswordSchema.safeParse({ ...valid, currentPassword: '' }).success).toBe(false);
    for (const newPassword of ['short1', 'abcdefgh', '12345678']) {
      expect(changePasswordSchema.safeParse({ ...valid, newPassword }).success).toBe(false);
    }
  });

  it('rejects a new password equal to the current one, on the newPassword field', () => {
    const result = changePasswordSchema.safeParse({
      currentPassword: 'Passw0rd123',
      newPassword: 'Passw0rd123',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['newPassword']);
  });
});
