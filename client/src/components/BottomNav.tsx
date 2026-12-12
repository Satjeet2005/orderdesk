import { useId, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { BOTTOM_NAV, moreLinksFor } from '../features/app/navigation';
import { useAuth } from '../features/auth/useAuth';
import { useToast } from '../features/toast/useToast';

const itemClass = ({ isActive }: { isActive: boolean }) =>
  `flex flex-1 flex-col items-center justify-center px-2 py-3 text-sm ${
    isActive ? 'font-semibold text-orange-900 underline underline-offset-4' : 'text-gray-700'
  }`;

// Mobile only (hidden from md up). Inbox, Today and Board for owners and staff, plus "More"
// for the remaining links and log out. Shown by Layout only inside /app.
export function BottomNav() {
  const { user, logout } = useAuth();
  const { showToast } = useToast();
  const { pathname } = useLocation();
  const [openAtPath, setOpenAtPath] = useState<string | null>(null);
  const panelId = useId();
  if (!user) return null;

  const open = openAtPath === pathname; // closes by itself on navigation
  const more = moreLinksFor(user.role);

  const handleLogout = async () => {
    try {
      await logout();
      showToast('You have been logged out.', 'success');
    } catch {
      showToast('Logout could not reach the server, but you are logged out here.', 'error');
    }
  };

  return (
    <nav
      aria-label="Bottom"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white md:hidden"
    >
      {open && (
        <ul id={panelId} className="border-b border-gray-200 bg-white p-2">
          {more.map((link) => (
            <li key={link.to}>
              <NavLink to={link.to} className="block rounded px-3 py-3 text-base">
                {link.label}
              </NavLink>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={handleLogout}
              className="block w-full rounded px-3 py-3 text-left text-base"
            >
              Log out
            </button>
          </li>
        </ul>
      )}
      <div className="flex">
        {BOTTOM_NAV.map((link) => (
          <NavLink key={link.to} to={link.to} className={itemClass}>
            {link.label}
          </NavLink>
        ))}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpenAtPath(open ? null : pathname)}
          className="flex flex-1 flex-col items-center justify-center px-2 py-3 text-sm text-gray-700"
        >
          More
        </button>
      </div>
    </nav>
  );
}
