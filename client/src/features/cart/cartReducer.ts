export const MAX_QTY = 20;
export const MAX_LINES = 30;
export const MAX_NOTES = 200;

// name and price are for DISPLAY only. The server recomputes every total from its own menu.
export interface CartLine {
  menuItemId: string;
  name: string;
  /** Integer paise, as last seen on the menu. */
  price: number;
  qty: number;
}

export interface CartState {
  lines: CartLine[];
  notes: string;
}

export interface CartItemInput {
  menuItemId: string;
  name: string;
  price: number;
}

export type CartAction =
  | { type: 'add'; item: CartItemInput }
  | { type: 'increment'; menuItemId: string }
  | { type: 'decrement'; menuItemId: string }
  | { type: 'remove'; menuItemId: string }
  | { type: 'setNotes'; notes: string }
  | { type: 'clear' }
  | { type: 'replace'; state: CartState };

export const EMPTY_CART: CartState = { lines: [], notes: '' };

export type AddOutcome = 'added' | 'max_qty' | 'cart_full';

// What would happen if this item were added now? Shared by the reducer and the UI (for toasts).
export function getAddOutcome(lines: CartLine[], menuItemId: string): AddOutcome {
  const existing = lines.find((l) => l.menuItemId === menuItemId);
  if (existing) return existing.qty >= MAX_QTY ? 'max_qty' : 'added';
  return lines.length >= MAX_LINES ? 'cart_full' : 'added';
}

// Returning the same `state` object means "nothing changed" (caps hit, unknown id).
export function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case 'add': {
      if (getAddOutcome(state.lines, action.item.menuItemId) !== 'added') return state;
      const { menuItemId, name, price } = action.item;
      const exists = state.lines.some((l) => l.menuItemId === menuItemId);
      const lines = exists
        ? // Refresh name/price too: the menu may have changed since the line was first added.
          state.lines.map((l) =>
            l.menuItemId === menuItemId ? { ...l, name, price, qty: l.qty + 1 } : l,
          )
        : [...state.lines, { menuItemId, name, price, qty: 1 }];
      return { ...state, lines };
    }
    case 'increment': {
      const line = state.lines.find((l) => l.menuItemId === action.menuItemId);
      if (!line || line.qty >= MAX_QTY) return state;
      return {
        ...state,
        lines: state.lines.map((l) => (l === line ? { ...l, qty: l.qty + 1 } : l)),
      };
    }
    case 'decrement': {
      const line = state.lines.find((l) => l.menuItemId === action.menuItemId);
      if (!line) return state;
      if (line.qty <= 1) return { ...state, lines: state.lines.filter((l) => l !== line) };
      return {
        ...state,
        lines: state.lines.map((l) => (l === line ? { ...l, qty: l.qty - 1 } : l)),
      };
    }
    case 'remove': {
      const lines = state.lines.filter((l) => l.menuItemId !== action.menuItemId);
      return lines.length === state.lines.length ? state : { ...state, lines };
    }
    case 'setNotes':
      return { ...state, notes: action.notes.slice(0, MAX_NOTES) };
    case 'clear':
      return state.lines.length === 0 && state.notes === '' ? state : EMPTY_CART;
    case 'replace':
      return action.state;
  }
}

export const itemCountOf = (lines: CartLine[]) => lines.reduce((sum, l) => sum + l.qty, 0);
export const subtotalOf = (lines: CartLine[]) => lines.reduce((sum, l) => sum + l.price * l.qty, 0);
