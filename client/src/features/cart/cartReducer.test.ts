import { describe, expect, it } from 'vitest';
import {
  EMPTY_CART,
  MAX_LINES,
  MAX_NOTES,
  MAX_QTY,
  cartReducer,
  getAddOutcome,
  itemCountOf,
  subtotalOf,
  type CartAction,
  type CartState,
} from './cartReducer';

const paneer = { menuItemId: 'a1', name: 'Paneer Tikka Wrap', price: 17900 };
const chai = { menuItemId: 'b2', name: 'Masala Chai', price: 6000 };

const run = (actions: CartAction[], start: CartState = EMPTY_CART) =>
  actions.reduce(cartReducer, start);

const manyLines = (count: number): CartState => ({
  notes: '',
  lines: Array.from({ length: count }, (_, i) => ({
    menuItemId: `id${i}`,
    name: `Item ${i}`,
    price: 100,
    qty: 1,
  })),
});

describe('cartReducer: add', () => {
  it('adds a new line with qty 1, and increments an existing one', () => {
    const one = run([{ type: 'add', item: paneer }]);
    expect(one.lines).toEqual([{ ...paneer, qty: 1 }]);
    const two = run([
      { type: 'add', item: paneer },
      { type: 'add', item: chai },
      { type: 'add', item: paneer },
    ]);
    expect(two.lines).toEqual([
      { ...paneer, qty: 2 },
      { ...chai, qty: 1 },
    ]);
  });

  it('refreshes name and price when an existing item is added again', () => {
    const state = run([
      { type: 'add', item: paneer },
      { type: 'add', item: { ...paneer, name: 'Paneer Tikka Wrap (new)', price: 19900 } },
    ]);
    expect(state.lines).toEqual([
      { menuItemId: 'a1', name: 'Paneer Tikka Wrap (new)', price: 19900, qty: 2 },
    ]);
  });

  it(`caps quantity at ${MAX_QTY}: the 21st add changes nothing`, () => {
    let state = EMPTY_CART;
    for (let i = 0; i < MAX_QTY; i++) state = cartReducer(state, { type: 'add', item: paneer });
    expect(state.lines[0]?.qty).toBe(MAX_QTY);
    expect(cartReducer(state, { type: 'add', item: paneer })).toBe(state); // same reference
  });

  it(`caps the cart at ${MAX_LINES} lines: a 31st distinct item is refused, existing lines still grow`, () => {
    const full = manyLines(MAX_LINES);
    expect(cartReducer(full, { type: 'add', item: chai })).toBe(full);
    const grown = cartReducer(full, {
      type: 'add',
      item: { menuItemId: 'id0', name: 'Item 0', price: 100 },
    });
    expect(grown.lines).toHaveLength(MAX_LINES);
    expect(grown.lines[0]?.qty).toBe(2);
  });

  it('getAddOutcome reports what an add would do', () => {
    expect(getAddOutcome([], 'x')).toBe('added');
    expect(getAddOutcome([{ ...paneer, qty: 19 }], 'a1')).toBe('added');
    expect(getAddOutcome([{ ...paneer, qty: 20 }], 'a1')).toBe('max_qty');
    expect(getAddOutcome(manyLines(MAX_LINES).lines, 'new')).toBe('cart_full');
    expect(getAddOutcome(manyLines(MAX_LINES).lines, 'id3')).toBe('added');
  });
});

describe('cartReducer: increment, decrement, remove', () => {
  const start = run([
    { type: 'add', item: paneer },
    { type: 'add', item: chai },
  ]);

  it('increment adds one, stops at the max, ignores unknown ids', () => {
    expect(cartReducer(start, { type: 'increment', menuItemId: 'a1' }).lines[0]?.qty).toBe(2);
    const maxed: CartState = { ...start, lines: [{ ...paneer, qty: MAX_QTY }] };
    expect(cartReducer(maxed, { type: 'increment', menuItemId: 'a1' })).toBe(maxed);
    expect(cartReducer(start, { type: 'increment', menuItemId: 'nope' })).toBe(start);
  });

  it('decrement subtracts one and removes the line when it reaches 0', () => {
    const two = cartReducer(start, { type: 'increment', menuItemId: 'a1' });
    expect(cartReducer(two, { type: 'decrement', menuItemId: 'a1' }).lines[0]?.qty).toBe(1);
    const removed = cartReducer(start, { type: 'decrement', menuItemId: 'a1' });
    expect(removed.lines.map((l) => l.menuItemId)).toEqual(['b2']);
    expect(cartReducer(start, { type: 'decrement', menuItemId: 'nope' })).toBe(start);
  });

  it('remove deletes the whole line regardless of quantity, and ignores unknown ids', () => {
    const big = run([
      { type: 'add', item: paneer },
      { type: 'increment', menuItemId: 'a1' },
      { type: 'increment', menuItemId: 'a1' },
    ]);
    expect(cartReducer(big, { type: 'remove', menuItemId: 'a1' }).lines).toEqual([]);
    expect(cartReducer(start, { type: 'remove', menuItemId: 'nope' })).toBe(start);
  });
});

describe('cartReducer: notes, clear, replace', () => {
  it(`setNotes truncates to ${MAX_NOTES} characters`, () => {
    expect(cartReducer(EMPTY_CART, { type: 'setNotes', notes: 'hello' }).notes).toBe('hello');
    expect(
      cartReducer(EMPTY_CART, { type: 'setNotes', notes: 'x'.repeat(500) }).notes,
    ).toHaveLength(MAX_NOTES);
  });

  it('clear empties lines and notes; clearing an empty cart changes nothing', () => {
    const state = run([
      { type: 'add', item: paneer },
      { type: 'setNotes', notes: 'no onions' },
    ]);
    expect(cartReducer(state, { type: 'clear' })).toEqual({ lines: [], notes: '' });
    expect(cartReducer(EMPTY_CART, { type: 'clear' })).toBe(EMPTY_CART);
  });

  it('replace swaps in a whole state (used when the account changes)', () => {
    const other = run([{ type: 'add', item: chai }]);
    expect(cartReducer(EMPTY_CART, { type: 'replace', state: other })).toBe(other);
  });

  it('never mutates the previous state', () => {
    const before = run([{ type: 'add', item: paneer }]);
    const snapshot = JSON.stringify(before);
    cartReducer(before, { type: 'increment', menuItemId: 'a1' });
    cartReducer(before, { type: 'decrement', menuItemId: 'a1' });
    cartReducer(before, { type: 'setNotes', notes: 'x' });
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

describe('cart totals', () => {
  it('itemCountOf sums quantities and subtotalOf sums price x qty in integer paise', () => {
    const state = run([
      { type: 'add', item: paneer },
      { type: 'add', item: paneer },
      { type: 'add', item: chai },
    ]);
    expect(itemCountOf(state.lines)).toBe(3);
    expect(subtotalOf(state.lines)).toBe(17900 * 2 + 6000);
    expect(subtotalOf([])).toBe(0);
  });
});
