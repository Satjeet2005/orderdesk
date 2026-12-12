import { useCallback, useEffect, useMemo, useReducer, useState, type ReactNode } from 'react';
import { useAuth } from '../auth/useAuth';
import { CartContext, type CartContextValue } from './CartContext';
import {
  EMPTY_CART,
  cartReducer,
  getAddOutcome,
  itemCountOf,
  subtotalOf,
  type CartItemInput,
  type CartState,
} from './cartReducer';
import { loadCart, saveCart } from './cartStorage';

const cartFor = (userId: string | null): CartState => (userId ? loadCart(userId) : EMPTY_CART);

export function CartProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [state, dispatch] = useReducer(cartReducer, userId, cartFor);

  // When the account changes (login, logout, different user), switch to THAT account's cart.
  // Done while rendering (React's "adjust state on prop change" pattern) so the old user's
  // cart is never shown or saved under the new user's key, not even for one frame.
  const [cartOwner, setCartOwner] = useState(userId);
  if (cartOwner !== userId) {
    setCartOwner(userId);
    dispatch({ type: 'replace', state: cartFor(userId) });
  }

  // Persist every change under the current user's key (nothing is stored for guests).
  useEffect(() => {
    if (cartOwner !== null && cartOwner === userId) saveCart(cartOwner, state);
  }, [cartOwner, userId, state]);

  const add = useCallback(
    (item: CartItemInput) => {
      const outcome = getAddOutcome(state.lines, item.menuItemId);
      dispatch({ type: 'add', item });
      return outcome;
    },
    [state.lines],
  );

  const value = useMemo<CartContextValue>(
    () => ({
      lines: state.lines,
      notes: state.notes,
      itemCount: itemCountOf(state.lines),
      estimatedSubtotal: subtotalOf(state.lines),
      add,
      increment: (menuItemId) => dispatch({ type: 'increment', menuItemId }),
      decrement: (menuItemId) => dispatch({ type: 'decrement', menuItemId }),
      remove: (menuItemId) => dispatch({ type: 'remove', menuItemId }),
      setNotes: (notes) => dispatch({ type: 'setNotes', notes }),
      clear: () => dispatch({ type: 'clear' }),
    }),
    [state, add],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}
