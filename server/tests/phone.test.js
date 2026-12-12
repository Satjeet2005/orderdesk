import { describe, it, expect } from 'vitest';
import { normalizePhone } from '../src/utils/phone.js';

describe('normalizePhone (default region IN)', () => {
  it.each([
    ['98765 43210', '+919876543210'],
    ['9876543210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'],
    ['+91-9876543210', '+919876543210'],
    ['  +919876543210  ', '+919876543210'],
    ['(+91) 98765 43210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+44 7911 123456', '+447911123456'],
  ])('%s -> %s', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });

  it.each([
    [''],
    ['   '],
    ['abc'],
    ['12345'],
    ['0000000000'],
    ['98765432'], // too short
    ['+91 98765 43210 123'], // too long
    ['9'.repeat(40)],
    [null],
    [undefined],
    [9876543210],
    [{}],
  ])('rejects %j', (raw) => {
    expect(normalizePhone(raw)).toBeNull();
  });

  it('never accepts the fictional demo block as a real number', () => {
    expect(normalizePhone('+91 00000 12345')).toBeNull();
    expect(normalizePhone('+9100000 12345')).toBeNull();
  });
});
