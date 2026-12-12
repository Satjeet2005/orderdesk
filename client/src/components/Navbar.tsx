import { useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../features/auth/useAuth';
import { useCart } from '../features/cart/useCart';
import { useToast } from '../features/toast/useToast';
import type { Role } from '../types/api';

interface NavItem {
  to: string;
  label: string;
  /** Roles that see this link. Omit for everyone. */
  roles?: Role[];
}

// Staff and owner have no cart or personal orders, so those links are customer-only.
// Admin links arrive with the owner/staff screens in Sprint 2.
const CUSTOMER_LINKS: NavItem[] = [
  { to: '/cart', label: 'Cart', roles: ['customer'] },
  { to: '/orders', label: 'My orders', roles: ['customer'] },
];

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `block rounded px-3 py-2 text-sm font-medium ${
    isActive ? 'bg-orange-100 text-orange-900' : 'text-gray-700 hover:bg-gray-100'
  }`;

export function Navbar() {
  const { user, isLoading, logout } = useAuth();
  const { showToast } = useToast();
  const { itemCount } = useCart();
  // The menu is "open" only for the path it was opened on, so it closes by itself on navigation.
  const [openAtPath, setOpenAtPath] = useState<string | null>(null);
  const { pathname } = useLocation();
  const open = openAtPath === pathname;

  const handleLogout = async () => {
    try {
      await logout();
      showToast('You have been logged out.', 'success');
    } catch {
      showToast(
        'Logout could not reach the server, but you are logged out on this device.',
        'error',
      );
    }
  };

  const links = CUSTOMER_LINKS.filter((l) => user && l.roles?.includes(user.role));

  return (
    <header className="border-b border-gray-200 bg-white">
      <nav
        aria-label="Primary"
        className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3"
      >
        <Link to="/" className="text-lg font-bold text-orange-700">
          OrderDesk
        </Link>

        <button
          type="button"
          className="rounded border border-gray-300 px-3 py-2 text-sm md:hidden"
          aria-expanded={open}
          aria-controls="primary-menu"
          onClick={() => setOpenAtPath(open ? null : pathname)}
        >
          <span className="sr-only">{open ? 'Close' : 'Open'} main menu</span>
          <span aria-hidden="true">{open ? '✕' : '☰'}</span>
        </button>

        <ul
          id="primary-menu"
          className={`${open ? 'flex' : 'hidden'} absolute inset-x-0 top-[3.5rem] z-40 flex-col gap-1 border-b border-gray-200 bg-white p-4 md:static md:flex md:flex-row md:items-center md:border-0 md:p-0`}
        >
          <li>
            <NavLink to="/menu" className={linkClass}>
              Menu
            </NavLink>
          </li>
          {links.map((link) => (
            <li key={link.to}>
              <NavLink to={link.to} className={linkClass}>
                {link.label}
                {link.to === '/cart' && itemCount > 0 && (
                  <>
                    {/* The count is spoken as part of the link name; the badge itself is decorative. */}
                    <span className="sr-only">
                      , {itemCount} {itemCount === 1 ? 'item' : 'items'}
                    </span>
                    <span
                      aria-hidden="true"
                      className="ml-2 inline-block min-w-5 rounded-full bg-orange-700 px-1.5 text-center text-xs text-white"
                    >
                      {itemCount}
                    </span>
                  </>
                )}
              </NavLink>
            </li>
          ))}
          {/* While the session is being restored, show neither guest nor user links. */}
          {!isLoading && !user && (
            <>
              <li>
                <NavLink to="/login" className={linkClass}>
                  Log in
                </NavLink>
              </li>
              <li>
                <NavLink to="/register" className={linkClass}>
                  Register
                </NavLink>
              </li>
            </>
          )}
          {!isLoading && user && (
            <>
              <li className="px-3 py-2 text-sm text-gray-600">
                <span className="sr-only">Signed in as </span>
                {user.name} ({user.role})
              </li>
              <li>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="block w-full rounded px-3 py-2 text-left text-sm font-medium text-gray-700 hover:bg-gray-100"
                >
                  Log out
                </button>
              </li>
            </>
          )}
        </ul>
      </nav>
    </header>
  );
}
