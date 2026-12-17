import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { hasBottomNav } from '../features/app/navigation';
import { useAuth } from '../features/auth/useAuth';
import { ConnectionIndicator } from '../features/realtime/ConnectionIndicator';
import { DemoBanner } from '../features/realtime/DemoBanner';
import { APP_NAME } from '../lib/constants';
import { BottomNav } from './BottomNav';
import { Navbar } from './Navbar';

export function Layout() {
  const { user } = useAuth();
  const { pathname } = useLocation();

  useEffect(() => {
    document.title = APP_NAME;
  }, []);

  const showBottomNav = Boolean(user) && hasBottomNav(user!.role) && pathname.startsWith('/app');

  return (
    <div className="flex min-h-screen flex-col bg-gray-50 text-gray-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2 focus:shadow"
      >
        Skip to main content
      </a>
      <Navbar />
      {user && <DemoBanner />}
      {user && pathname.startsWith('/app') && (
        <div className="mx-auto w-full max-w-5xl px-4 pt-2 text-right">
          <ConnectionIndicator />
        </div>
      )}
      <main
        id="main-content"
        tabIndex={-1}
        className={`mx-auto w-full max-w-5xl flex-1 px-4 py-6 ${showBottomNav ? 'pb-24 md:pb-6' : ''}`}
      >
        <Outlet />
      </main>
      <footer className="border-t border-gray-200 bg-white py-4 text-center text-sm text-gray-500">
        {APP_NAME}: an inbox for local business enquiries.
      </footer>
      {showBottomNav && <BottomNav />}
    </div>
  );
}
