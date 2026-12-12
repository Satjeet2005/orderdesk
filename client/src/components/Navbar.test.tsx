import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../features/auth/AuthContext';
import { CartProvider } from '../features/cart/CartProvider';
import { ToastProvider } from '../features/toast/ToastProvider';
import type { Role, User } from '../types/api';
import { Layout } from './Layout';

const makeUser = (role: Role): User => ({ id: '1', name: 'Pat', email: 'p@example.com', role });

function renderLayout(user: User | null, isLoading = false) {
  const value: AuthContextValue = {
    user,
    isLoading,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  };
  return render(
    <AuthContext.Provider value={value}>
      <ToastProvider>
        <CartProvider>
          <MemoryRouter>
            <Routes>
              <Route element={<Layout />}>
                <Route index element={<p>home content</p>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </CartProvider>
      </ToastProvider>
    </AuthContext.Provider>,
  );
}

const nav = () => within(screen.getByRole('navigation', { name: 'Primary' }));

describe('Layout and Navbar', () => {
  it('has a skip link first, a main landmark it points to, a banner and a footer', () => {
    renderLayout(null);
    const skip = screen.getByRole('link', { name: /skip to main content/i });
    expect(skip).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(document.body.querySelector('a')).toBe(skip);
  });

  it('guest: menu, log in, register; no cart or orders', () => {
    renderLayout(null);
    expect(nav().getByRole('link', { name: 'Menu' })).toBeInTheDocument();
    expect(nav().getByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(nav().getByRole('link', { name: 'Register' })).toBeInTheDocument();
    expect(nav().queryByRole('link', { name: 'Cart' })).not.toBeInTheDocument();
    expect(nav().queryByRole('link', { name: 'My orders' })).not.toBeInTheDocument();
  });

  it('customer: cart and my orders and log out; no login links', () => {
    renderLayout(makeUser('customer'));
    expect(nav().getByRole('link', { name: 'Cart' })).toBeInTheDocument();
    expect(nav().getByRole('link', { name: 'My orders' })).toBeInTheDocument();
    expect(nav().getByRole('button', { name: 'Log out' })).toBeInTheDocument();
    expect(nav().queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
  });

  it.each<Role>(['staff', 'owner'])('%s: the cart and my orders links are hidden', (role) => {
    renderLayout(makeUser(role));
    expect(nav().queryByRole('link', { name: 'Cart' })).not.toBeInTheDocument();
    expect(nav().queryByRole('link', { name: 'My orders' })).not.toBeInTheDocument();
    expect(nav().getByRole('button', { name: 'Log out' })).toBeInTheDocument();
  });

  it('shows neither guest nor user links while the session is restoring', () => {
    renderLayout(null, true);
    expect(nav().queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
    expect(nav().queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
  });

  it('the mobile menu button toggles aria-expanded', async () => {
    const user = userEvent.setup();
    renderLayout(null);
    const toggle = nav().getByRole('button', { name: /main menu/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'primary-menu');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });
});
