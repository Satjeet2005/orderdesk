import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Routes, useLocation } from 'react-router-dom';
import { AuthContext, type AuthContextValue } from '../features/auth/AuthContext';
import { CartProvider } from '../features/cart/CartProvider';
import { useCart } from '../features/cart/useCart';
import { ToastProvider } from '../features/toast/ToastProvider';
import type { Role, User } from '../types/api';

export const makeUser = (role: Role, id = `${role}-1`): User => ({
  id,
  name: `Test ${role}`,
  email: `${role}@example.com`,
  role,
});

export type Who = User | 'guest' | 'loading';

export function authValueFor(who: Who): AuthContextValue {
  const noop = () => Promise.reject(new Error('not used in this test'));
  return {
    user: typeof who === 'object' ? who : null,
    isLoading: who === 'loading',
    login: noop,
    register: noop,
    logout: () => Promise.resolve(),
  };
}

// Always rendered: where the app is, and how many items are in the cart.
function Probe() {
  const { pathname, search, state } = useLocation();
  const { itemCount } = useCart();
  const from = (state as { from?: { pathname: string; search: string } } | null)?.from;
  return (
    <div>
      <p data-testid="url">{`${pathname}${search}`}</p>
      <p data-testid="from">{from ? `${from.pathname}${from.search}` : ''}</p>
      <p data-testid="cart-count">{itemCount}</p>
    </div>
  );
}

interface Options {
  who: Who;
  entry?: string;
  routes: ReactNode;
}

// Real router, toasts, cart and React Query (no retries); only the logged-in user is supplied.
export function renderWithApp({ who, entry = '/', routes }: Options) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (value: AuthContextValue) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <AuthContext.Provider value={value}>
          <ToastProvider>
            <CartProvider>
              <Probe />
              <Routes>{routes}</Routes>
            </CartProvider>
          </ToastProvider>
        </AuthContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const utils = render(tree(authValueFor(who)));
  return {
    ...utils,
    /** Re-render as someone else (simulates login, logout or switching accounts). */
    switchTo: (next: Who) => utils.rerender(tree(authValueFor(next))),
  };
}

export const cartKey = (userId: string) => `orderdesk.cart.v1.${userId}`;
export const seedCart = (userId: string, lines: unknown[], notes = '') =>
  localStorage.setItem(cartKey(userId), JSON.stringify({ version: 1, lines, notes }));
