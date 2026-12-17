import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../features/auth/AuthProvider';
import { resetSessionRestore } from '../features/auth/session';
import type { SocketFactory } from '../features/realtime/controller';
import { RealtimeProvider } from '../features/realtime/RealtimeProvider';
import { ToastProvider } from '../features/toast/ToastProvider';
import { clearAccessToken } from '../lib/tokenStore';
import { mockSocketFactory } from './mockSocket';

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <output data-testid="url">{`${pathname}${search}`}</output>;
}

// The real app shell, providers and routes, on a fake network. The caller keeps the QueryClient so
// tests can look inside the cache.
export function renderApp(
  entry: string,
  realtime: { socketFactory?: SocketFactory; flushMs?: number; markMs?: number } = {},
) {
  resetSessionRestore();
  clearAccessToken();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <ToastProvider>
          <AuthProvider>
            <RealtimeProvider
              socketFactory={realtime.socketFactory ?? mockSocketFactory().factory}
              flushMs={realtime.flushMs ?? 0}
              markMs={realtime.markMs}
            >
              <App />
            </RealtimeProvider>
            <LocationProbe />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}
