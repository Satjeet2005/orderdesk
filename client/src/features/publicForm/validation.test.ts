import { describe, expect, it } from 'vitest';
import { validateForm, type FormValues } from './validation';

const ok: FormValues = {
  name: 'Asha Rao',
  phone: '98765 43210',
  email: '',
  message: 'Looking for a 2 BHK',
  budget: '',
  timeline: '',
  consent: true,
};

describe('validateForm', () => {
  it('accepts a normal submission', () => {
    expect(validateForm(ok)).toEqual({});
  });

  it('requires name, phone, message and consent', () => {
    const errors = validateForm({ ...ok, name: ' ', phone: '', message: '', consent: false });
    expect(Object.keys(errors).sort()).toEqual(['consent', 'message', 'name', 'phone']);
  });

  it('accepts common phone formats and rejects obvious non-numbers', () => {
    for (const phone of [
      '98765 43210',
      '+91 98765-43210',
      '(0172) 255 1234',
      '09876543210',
      '+919876543210',
    ]) {
      expect(validateForm({ ...ok, phone }).phone, phone).toBeUndefined();
    }
    for (const phone of [
      'abc',
      '12345',
      '98765 abc 10',
      '1'.repeat(16),
      '++9198765',
      'hello@x.com',
    ]) {
      expect(validateForm({ ...ok, phone }).phone, phone).toBeDefined();
    }
  });

  it('email is optional but checked when present', () => {
    expect(validateForm({ ...ok, email: 'a@b.co' }).email).toBeUndefined();
    expect(validateForm({ ...ok, email: 'nope' }).email).toBeDefined();
  });

  it('enforces the server length limits', () => {
    expect(validateForm({ ...ok, name: 'x'.repeat(81) }).name).toBeDefined();
    expect(validateForm({ ...ok, message: 'x'.repeat(2001) }).message).toBeDefined();
    expect(validateForm({ ...ok, budget: 'x'.repeat(41) }).budget).toBeDefined();
  });
});
