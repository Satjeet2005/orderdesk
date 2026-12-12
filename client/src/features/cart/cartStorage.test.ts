import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_CART, type CartState } from './cartReducer';
import { clearAllStoredCarts, loadCart, saveCart } from './cartStorage';

const KEY = (id: string) => `orderdesk.cart.v1.${id}`;
const cart: CartState = {
  lines: [
    { menuItemId: 'a1', name: 'Paneer Tikka Wrap', price: 17900, qty: 2 },
    { menuItemId: 'b2', name: 'Masala Chai', price: 6000, qty: 1 },
  ],
  notes: 'No onions',
};
const valid = { version: 1, lines: cart.lines, notes: cart.notes };

beforeEach(() => localStorage.clear());

describe('cart storage', () => {
  it('round-trips a cart', () => {
    saveCart('u1', cart);
    expect(loadCart('u1')).toEqual(cart);
  });

  it('stores each user under their own key and never mixes them', () => {
    saveCart('u1', cart);
    expect(localStorage.getItem(KEY('u1'))).not.toBeNull();
    expect(localStorage.getItem(KEY('u2'))).toBeNull();
    expect(loadCart('u2')).toEqual(EMPTY_CART);
    saveCart('u2', { lines: [], notes: 'other' });
    expect(loadCart('u1')).toEqual(cart);
  });

  it('stores only display data: ids, names, prices, quantities, notes (no tokens)', () => {
    saveCart('u1', cart);
    const stored = JSON.parse(localStorage.getItem(KEY('u1')) ?? '{}');
    expect(Object.keys(stored).sort()).toEqual(['lines', 'notes', 'version']);
    expect(Object.keys(stored.lines[0]).sort()).toEqual(['menuItemId', 'name', 'price', 'qty']);
  });

  describe('ignores corrupt or outdated data without throwing', () => {
    const bad: [string, string][] = [
      ['invalid JSON', '{not json'],
      ['empty string', ''],
      ['JSON null', 'null'],
      ['an array', '[]'],
      ['a number', '42'],
      ['a plain string', '"hello"'],
      ['missing version', JSON.stringify({ lines: cart.lines, notes: '' })],
      ['an older version', JSON.stringify({ ...valid, version: 0 })],
      ['a newer version', JSON.stringify({ ...valid, version: 2 })],
      ['lines is not an array', JSON.stringify({ ...valid, lines: 'x' })],
      ['a non-integer qty', JSON.stringify({ ...valid, lines: [{ ...cart.lines[0], qty: 1.5 }] })],
      ['qty 0', JSON.stringify({ ...valid, lines: [{ ...cart.lines[0], qty: 0 }] })],
      ['qty above the cap', JSON.stringify({ ...valid, lines: [{ ...cart.lines[0], qty: 21 }] })],
      ['a negative price', JSON.stringify({ ...valid, lines: [{ ...cart.lines[0], price: -5 }] })],
      [
        'a fractional price',
        JSON.stringify({ ...valid, lines: [{ ...cart.lines[0], price: 99.5 }] }),
      ],
      ['a string price', JSON.stringify({ ...valid, lines: [{ ...cart.lines[0], price: '100' }] })],
      [
        'a missing name',
        JSON.stringify({ ...valid, lines: [{ menuItemId: 'a', price: 1, qty: 1 }] }),
      ],
      [
        'an enormous name',
        JSON.stringify({ ...valid, lines: [{ ...cart.lines[0], name: 'x'.repeat(500) }] }),
      ],
      ['duplicate lines', JSON.stringify({ ...valid, lines: [cart.lines[0], cart.lines[0]] })],
      [
        'too many lines',
        JSON.stringify({
          ...valid,
          lines: Array.from({ length: 31 }, (_, i) => ({
            menuItemId: `i${i}`,
            name: 'n',
            price: 1,
            qty: 1,
          })),
        }),
      ],
      ['oversized notes', JSON.stringify({ ...valid, notes: 'x'.repeat(201) })],
      ['non-string notes', JSON.stringify({ ...valid, notes: 5 })],
    ];

    it.each(bad)('%s', (_name, raw) => {
      localStorage.setItem(KEY('u1'), raw);
      expect(() => loadCart('u1')).not.toThrow();
      expect(loadCart('u1')).toEqual(EMPTY_CART);
    });
  });

  it('does not throw when storage itself is unavailable', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(loadCart('u1')).toEqual(EMPTY_CART);
    expect(() => saveCart('u1', cart)).not.toThrow();
    getItem.mockRestore();
    setItem.mockRestore();
  });

  it('clearAllStoredCarts removes every cart key (any user, any version) and nothing else', () => {
    saveCart('u1', cart);
    saveCart('u2', cart);
    localStorage.setItem('orderdesk.cart.v0.old', 'x');
    localStorage.setItem('unrelated', 'keep');
    clearAllStoredCarts();
    expect(localStorage.getItem(KEY('u1'))).toBeNull();
    expect(localStorage.getItem(KEY('u2'))).toBeNull();
    expect(localStorage.getItem('orderdesk.cart.v0.old')).toBeNull();
    expect(localStorage.getItem('unrelated')).toBe('keep');
  });
});
