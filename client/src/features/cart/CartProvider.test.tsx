import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { cartKey, makeUser, renderWithApp, seedCart } from '../../test/renderWithApp';
import { CartProvider } from './CartProvider';
import { useCart } from './useCart';
import { useAuth } from '../auth/useAuth';
import { installFakeApi } from '../../test/fakeApi';
import { AuthProvider } from '../auth/AuthProvider';
import { resetSessionRestore } from '../auth/session';
import { clearAccessToken } from '../../lib/tokenStore';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const paneer = { menuItemId: 'a1', name: 'Paneer Tikka Wrap', price: 17900 };

function Controls() {
  const { lines, notes, itemCount, add, setNotes, clear } = useCart();
  return (
    <div>
      <p data-testid="lines">{lines.map((l) => `${l.name}x${l.qty}`).join(',')}</p>
      <p data-testid="notes">{notes}</p>
      <p data-testid="count">{itemCount}</p>
      <button onClick={() => add(paneer)}>add</button>
      <button onClick={() => setNotes('no onions')}>note</button>
      <button onClick={clear}>clear</button>
    </div>
  );
}

const routes = <Route path="*" element={<Controls />} />;
const stored = (userId: string) => JSON.parse(localStorage.getItem(cartKey(userId)) ?? 'null');

beforeEach(() => localStorage.clear());

describe('CartProvider: persistence', () => {
  it('saves changes under the logged-in user’s key, and a later visit loads them', async () => {
    const user = userEvent.setup();
    const first = renderWithApp({ who: makeUser('customer', 'u1'), routes });
    await user.click(screen.getByText('add'));
    await user.click(screen.getByText('add'));
    await user.click(screen.getByText('note'));

    expect(stored('u1')).toEqual({
      version: 1,
      lines: [{ ...paneer, qty: 2 }],
      notes: 'no onions',
    });
    first.unmount();

    renderWithApp({ who: makeUser('customer', 'u1'), routes });
    expect(screen.getByTestId('lines')).toHaveTextContent('Paneer Tikka Wrapx2');
    expect(screen.getByTestId('notes')).toHaveTextContent('no onions');
  });

  it('starts empty, without crashing, when the stored data is corrupt', () => {
    localStorage.setItem(cartKey('u1'), '{definitely not json');
    renderWithApp({ who: makeUser('customer', 'u1'), routes });
    expect(screen.getByTestId('lines')).toBeEmptyDOMElement();
    // ...and the corrupt value is replaced by a valid empty cart.
    expect(stored('u1')).toEqual({ version: 1, lines: [], notes: '' });
  });

  it('ignores outdated-version data', () => {
    localStorage.setItem(cartKey('u1'), JSON.stringify({ version: 0, lines: [paneer], notes: '' }));
    renderWithApp({ who: makeUser('customer', 'u1'), routes });
    expect(screen.getByTestId('count')).toHaveTextContent('0');
  });

  it('stores nothing for guests', async () => {
    const user = userEvent.setup();
    renderWithApp({ who: 'guest', routes });
    await user.click(screen.getByText('add')); // the context works, but nothing is persisted
    expect(localStorage.length).toBe(0);
  });

  it('clear empties the cart and the stored copy', async () => {
    const user = userEvent.setup();
    seedCart('u1', [{ ...paneer, qty: 3 }], 'hi');
    renderWithApp({ who: makeUser('customer', 'u1'), routes });
    await user.click(screen.getByText('clear'));
    expect(screen.getByTestId('count')).toHaveTextContent('0');
    expect(stored('u1')).toEqual({ version: 1, lines: [], notes: '' });
  });
});

describe('CartProvider: switching accounts', () => {
  it('each account has its own cart; switching never shows or overwrites the other', async () => {
    const user = userEvent.setup();
    seedCart('alice', [{ ...paneer, qty: 2 }]);
    const app = renderWithApp({ who: makeUser('customer', 'alice'), routes });
    expect(screen.getByTestId('count')).toHaveTextContent('2');

    act(() => app.switchTo(makeUser('customer', 'bob')));
    expect(screen.getByTestId('count')).toHaveTextContent('0'); // bob does not see alice's cart
    await user.click(screen.getByText('add'));
    expect(stored('bob').lines).toEqual([{ ...paneer, qty: 1 }]);
    expect(stored('alice').lines).toEqual([{ ...paneer, qty: 2 }]); // alice's is untouched

    act(() => app.switchTo(makeUser('customer', 'alice')));
    expect(screen.getByTestId('count')).toHaveTextContent('2');
  });

  it('logging out (no user) empties the in-memory cart but keeps it stored for next login', () => {
    seedCart('alice', [{ ...paneer, qty: 2 }]);
    const app = renderWithApp({ who: makeUser('customer', 'alice'), routes });
    act(() => app.switchTo('guest'));
    expect(screen.getByTestId('count')).toHaveTextContent('0');
    expect(stored('alice').lines).toHaveLength(1); // session expiry must not lose the cart

    act(() => app.switchTo(makeUser('customer', 'alice')));
    expect(screen.getByTestId('count')).toHaveTextContent('2');
  });
});

describe('explicit logout clears saved carts', () => {
  beforeEach(() => {
    resetSessionRestore();
    clearAccessToken();
  });

  it('AuthProvider.logout removes every stored cart on the browser', async () => {
    seedCart('alice', [{ ...paneer, qty: 2 }]);
    seedCart('bob', [{ ...paneer, qty: 1 }]);
    installFakeApi({
      'POST /auth/refresh': () => ({ status: 200, data: { accessToken: 't' } }),
      'GET /auth/me': () => ({ status: 200, data: { user: makeUser('customer', 'alice') } }),
      'POST /auth/logout': () => ({ status: 204 }),
    });

    function CountProbe() {
      return <p data-testid="count">{useCart().itemCount}</p>;
    }
    // Real logout through the auth context the provider creates.
    function LogoutButton() {
      const { logout } = useAuth();
      return <button onClick={() => void logout()}>Log out now</button>;
    }

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AuthProvider>
            <CartProvider>
              <LogoutButton />
              <CountProbe />
            </CartProvider>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText('2'); // alice restored with her cart

    await userEvent.click(screen.getByRole('button', { name: 'Log out now' }));
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('0'));

    expect(localStorage.getItem(cartKey('alice'))).toBeNull();
    expect(localStorage.getItem(cartKey('bob'))).toBeNull();
    expect(screen.getByTestId('count')).toHaveTextContent('0');
  });
});
