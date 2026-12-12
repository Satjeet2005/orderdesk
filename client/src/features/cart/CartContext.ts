import { createContext } from 'react';
import type { AddOutcome, CartItemInput, CartLine } from './cartReducer';

export interface CartContextValue {
  lines: CartLine[];
  notes: string;
  /** Total quantity across all lines (for the navbar badge). */
  itemCount: number;
  /** Estimated only: the server recomputes the real total from its own prices. */
  estimatedSubtotal: number;
  add: (item: CartItemInput) => AddOutcome;
  increment: (menuItemId: string) => void;
  decrement: (menuItemId: string) => void;
  remove: (menuItemId: string) => void;
  setNotes: (notes: string) => void;
  clear: () => void;
}

export const CartContext = createContext<CartContextValue | null>(null);
