import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { cartKey, makeUser, renderWithApp, seedCart, type Who } from '../test/renderWithApp';
import { CartPage } from './CartPage';

const PANEER = { menuItemId: 'a1', name: 'Paneer Tikka Wrap', price: 17900 };
const CHAI = { menuItemId: 'a3', name: 'Masala Chai', price: 6000 };

const routes = (
  <>
    <Route path="/cart" element={<CartPage />} />
    <Route path="/menu" element={<h1>menu page</h1>} />
    <Route path="/checkout" element={<h1>checkout page</h1>} />
  </>
);

function setup(lines: unknown[] = [], notes = '') {
  if (lines.length > 0 || notes) seedCart('customer-1', lines, notes);
  return renderWithApp({ who: makeUser('customer'), entry: '/cart', routes });
}
const stored = () => JSON.parse(localStorage.getItem(cartKey('customer-1')) ?? 'null');
const row = (name: string) => screen.getByRole('heading', { name }).closest('li')!;

beforeEach(() => localStorage.clear());

describe('CartPage', () => {
  it('shows an empty state with a link to the menu', async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByRole('heading', { name: 'Your cart is empty' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Proceed to checkout' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Browse the menu' }));
    expect(screen.getByRole('heading', { name: 'menu page' })).toBeInTheDocument();
  });

  it('lists lines with unit price and estimated line totals, plus an estimated subtotal', () => {
    setup([
      { ...PANEER, qty: 2 },
      { ...CHAI, qty: 1 },
    ]);
    const paneer = within(row('Paneer Tikka Wrap'));
    expect(paneer.getByText('₹179.00 each')).toBeInTheDocument();
    expect(paneer.getByText('₹358.00')).toBeInTheDocument();
    expect(paneer.getByText('Est.')).toBeInTheDocument();
    expect(within(row('Masala Chai')).getByText('₹60.00')).toBeInTheDocument();

    expect(screen.getByText('Estimated subtotal')).toBeInTheDocument();
    expect(screen.getByText('₹418.00')).toBeInTheDocument(); // 2 x 179.00 + 60.00
    expect(screen.getByText(/this is an estimate/i)).toBeInTheDocument();
    expect(screen.queryByText(/^total$/i)).not.toBeInTheDocument(); // no unlabelled "Total"
  });

  it('quantity buttons have specific accessible names that include the item', () => {
    setup([{ ...PANEER, qty: 2 }]);
    expect(
      screen.getByRole('button', { name: 'Increase quantity of Paneer Tikka Wrap' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Decrease quantity of Paneer Tikka Wrap' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Remove Paneer Tikka Wrap from cart' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Quantity of Paneer Tikka Wrap:')).toHaveClass('sr-only');
  });

  it('steppers change the quantity and the estimated totals, and persist', async () => {
    const user = userEvent.setup();
    setup([{ ...PANEER, qty: 1 }]);
    await user.click(
      screen.getByRole('button', { name: 'Increase quantity of Paneer Tikka Wrap' }),
    );
    expect(within(row('Paneer Tikka Wrap')).getByText('₹358.00')).toBeInTheDocument();
    expect(stored().lines[0].qty).toBe(2);

    await user.click(
      screen.getByRole('button', { name: 'Decrease quantity of Paneer Tikka Wrap' }),
    );
    expect(stored().lines[0].qty).toBe(1);
    expect(screen.getByText('₹179.00', { selector: 'span' })).toBeInTheDocument();
  });

  it('decreasing from 1 removes the line; removing the last line shows the empty state', async () => {
    const user = userEvent.setup();
    setup([
      { ...PANEER, qty: 1 },
      { ...CHAI, qty: 1 },
    ]);
    await user.click(
      screen.getByRole('button', { name: 'Decrease quantity of Paneer Tikka Wrap' }),
    );
    expect(screen.queryByRole('heading', { name: 'Paneer Tikka Wrap' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Masala Chai' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove Masala Chai from cart' }));
    expect(screen.getByRole('heading', { name: 'Your cart is empty' })).toBeInTheDocument();
  });

  it('stops at quantity 20: the increase button is disabled', async () => {
    const user = userEvent.setup();
    setup([{ ...PANEER, qty: 19 }]);
    const increase = screen.getByRole('button', { name: 'Increase quantity of Paneer Tikka Wrap' });
    await user.click(increase);
    expect(increase).toBeDisabled();
    expect(stored().lines[0].qty).toBe(20);
    await user.click(increase); // no effect
    expect(stored().lines[0].qty).toBe(20);
  });

  it('notes: labelled, limited to 200 characters, with a live count, persisted', async () => {
    const user = userEvent.setup();
    setup([{ ...PANEER, qty: 1 }]);
    const notes = screen.getByLabelText('Notes for the kitchen (optional)');
    expect(notes).toHaveAttribute('maxlength', '200');
    expect(notes).toHaveAttribute('aria-describedby', 'cart-notes-count');
    expect(screen.getByText('0/200 characters')).toBeInTheDocument();

    await user.click(notes);
    await user.paste('x'.repeat(250));
    expect(screen.getByText('200/200 characters')).toBeInTheDocument();
    expect(stored().notes).toHaveLength(200);
  });

  it('Clear cart empties lines and notes', async () => {
    const user = userEvent.setup();
    setup([{ ...PANEER, qty: 2 }], 'hello');
    await user.click(screen.getByRole('button', { name: 'Clear cart' }));
    expect(screen.getByRole('heading', { name: 'Your cart is empty' })).toBeInTheDocument();
    expect(stored()).toEqual({ version: 1, lines: [], notes: '' });
  });

  it('Proceed to checkout is a link to /checkout', async () => {
    const user = userEvent.setup();
    setup([{ ...PANEER, qty: 1 }]);
    const proceed = screen.getByRole('link', { name: 'Proceed to checkout' });
    expect(proceed).toHaveAttribute('href', '/checkout');
    await user.click(proceed);
    expect(screen.getByRole('heading', { name: 'checkout page' })).toBeInTheDocument();
  });

  it('ignores a corrupt saved cart and shows the empty state', () => {
    localStorage.setItem(cartKey('customer-1'), '{{{');
    renderWithApp({ who: makeUser('customer'), entry: '/cart', routes });
    expect(screen.getByRole('heading', { name: 'Your cart is empty' })).toBeInTheDocument();
  });
});

// The real app routes and layout, with only the logged-in user faked.
function renderFullApp(who: Who, entry = '/cart') {
  return renderWithApp({ who, entry, routes: <Route path="/*" element={<App />} /> });
}

describe('/cart route protection (ProtectedRoute) and the navbar cart link', () => {
  it('shows a loading state, not the cart and not the login page, while the session restores', () => {
    renderFullApp('loading');
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /your cart/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Log in' })).not.toBeInTheDocument();
  });

  it('sends a guest to /login (and remembers /cart as the return-to)', () => {
    renderFullApp('guest');
    expect(screen.getByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.getAllByTestId('url')[0]).toHaveTextContent('/login');
    expect(screen.getAllByTestId('from')[0]).toHaveTextContent('/cart');
  });

  it.each(['staff', 'owner'] as const)('shows %s the "no access" page, not the cart', (role) => {
    renderFullApp(makeUser(role));
    expect(screen.getByRole('heading', { name: /don.t have access/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /your cart/i })).not.toBeInTheDocument();
  });

  it('lets a customer in', () => {
    renderFullApp(makeUser('customer'));
    expect(screen.getByRole('heading', { name: 'Your cart is empty' })).toBeInTheDocument();
  });

  it('navbar: customers get a Cart link whose name includes the item count; the badge is decorative', () => {
    seedCart('customer-1', [
      { ...PANEER, qty: 2 },
      { ...CHAI, qty: 1 },
    ]);
    renderFullApp(makeUser('customer'), '/menu');
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    expect(nav.getByRole('link', { name: 'Cart, 3 items' })).toBeInTheDocument();
    expect(nav.getByText('3')).toHaveAttribute('aria-hidden', 'true');
  });

  it('navbar: the count updates when items are added or removed, and is singular for 1', async () => {
    const user = userEvent.setup();
    seedCart('customer-1', [{ ...PANEER, qty: 1 }]);
    renderFullApp(makeUser('customer'));
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    expect(nav.getByRole('link', { name: 'Cart, 1 item' })).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Increase quantity of Paneer Tikka Wrap' }),
    );
    expect(nav.getByRole('link', { name: 'Cart, 2 items' })).toBeInTheDocument();
  });

  it('navbar: an empty cart is just "Cart" with no badge', () => {
    renderFullApp(makeUser('customer'), '/menu');
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    expect(nav.getByRole('link', { name: 'Cart' })).toBeInTheDocument();
  });

  it.each(['staff', 'owner'] as const)('navbar: %s has no cart link', (role) => {
    renderFullApp(makeUser(role), '/menu');
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    expect(nav.queryByRole('link', { name: /^Cart/ })).not.toBeInTheDocument();
  });

  it('navbar: guests have no cart link', () => {
    renderFullApp('guest', '/menu');
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    expect(nav.queryByRole('link', { name: /^Cart/ })).not.toBeInTheDocument();
  });
});
