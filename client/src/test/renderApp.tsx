import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../features/auth/AuthProvider';
import { resetSessionRestore } from '../features/auth/session';
import { ToastProvider } from '../features/toast/ToastProvider';
import { clearAccessToken } from '../lib/tokenStore';

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <output data-testid="url">{`${pathname}${search}`}</output>;
}

// The real app shell, providers and routes, on a fake network. The caller keeps the QueryClient so
// tests can look inside the cache.
export function renderApp(entry: string) {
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
            <App />
            <LocationProbe />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}
