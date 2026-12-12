import { useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { BUSINESS_PARAM, useSelectedBusiness } from '../features/app/useSelectedBusiness';
import { BusinessSwitcher } from '../features/app/BusinessSwitcher';
import { navLinksFor } from '../features/app/navigation';
import { useAuth } from '../features/auth/useAuth';
import { useToast } from '../features/toast/useToast';
import { APP_NAME } from '../lib/constants';

// Active state is shown with weight and an underline as well as colour, and NavLink sets
// aria-current="page", so nothing depends on colour alone.
const linkClass = ({ isActive }: { isActive: boolean }) =>
  `block rounded px-3 py-2 text-sm font-medium ${
    isActive
      ? 'bg-orange-100 font-semibold text-orange-900 underline underline-offset-4'
      : 'text-gray-700 hover:bg-gray-100'
  }`;

export function Navbar() {
  const { user, isLoading, logout } = useAuth();
  const { showToast } = useToast();
  const { businessId } = useSelectedBusiness();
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

  const links = user ? navLinksFor(user.role) : [];
  // Admins keep their chosen business as they move around (links stay shareable).
  const withBusiness = (to: string) =>
    user?.role === 'agency_admin' && businessId ? `${to}?${BUSINESS_PARAM}=${businessId}` : to;

  return (
    <header className="border-b border-gray-200 bg-white">
      <nav
        aria-label="Primary"
        className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3"
      >
        <Link to="/" className="text-lg font-bold text-orange-700">
          {APP_NAME}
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
          {links.map((link) => (
            <li key={link.to}>
              <NavLink to={withBusiness(link.to)} className={linkClass}>
                {link.label}
              </NavLink>
            </li>
          ))}
          {!isLoading && user?.role === 'agency_admin' && (
            <li className="px-3 py-2">
              <BusinessSwitcher />
            </li>
          )}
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
                  Sign up
                </NavLink>
              </li>
            </>
          )}
          {!isLoading && user && (
            <>
              <li className="px-3 py-2 text-sm text-gray-600">
                <span className="sr-only">Signed in as </span>
                {user.name} ({user.role.replace('_', ' ')})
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
