import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { http, setSessionExpiredHandler } from '../../api/http';
import { clearAccessToken, getAccessToken } from '../../lib/tokenStore';
import { installFakeApi } from '../../test/fakeApi';
import type { User } from '../../types/api';
import { AuthProvider } from './AuthProvider';
import { resetSessionRestore } from './session';
import { useAuth } from './useAuth';

const demo: User = {
  id: 'u1',
  name: 'Demo Owner',
  email: 'owner@jawab.demo',
  role: 'business_owner',
  agencyId: 'a1',
  businessId: 'b1',
  mustChangePassword: false,
  isDemoAccount: true,
};
const unauthorized = { status: 401, data: { error: { code: 'UNAUTHENTICATED', message: 'no' } } };

function Probe() {
  const { user, isLoading, login, logout } = useAuth();
  const location = useLocation();
  const from = (location.state as { from?: { pathname: string } } | null)?.from?.pathname;
  return (
    <div>
      <p data-testid="state">
        {isLoading ? 'loading' : user ? `user:${user.email}` : 'guest'} at {location.pathname}
        {from ? ` from ${from}` : ''}
      </p>
      <button onClick={() => void login('owner@jawab.demo', 'Demo@1234')}>login</button>
      <button onClick={() => void logout()}>logout</button>
    </div>
  );
}

function renderApp(strict = false, path = '/about') {
  const tree = (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

beforeEach(() => {
  resetSessionRestore();
  clearAccessToken();
});
afterEach(() => setSessionExpiredHandler(null));

describe('AuthProvider: session restore on start', () => {
  it('restores the user with ONE refresh even under StrictMode double effects', async () => {
    const api = installFakeApi({
      'POST /auth/refresh': () => ({ status: 200, data: { accessToken: 'tok' } }),
      'GET /auth/me': () => ({ status: 200, data: { user: demo } }),
    });
    renderApp(true);

    expect(screen.getByTestId('state')).toHaveTextContent('loading');
    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent('user:owner@jawab.demo'),
    );
    expect(api.count('POST /auth/refresh')).toBe(1);
    expect(api.count('GET /auth/me')).toBe(1);
    expect(getAccessToken()).toBe('tok');
  });

  it('a guest (no valid cookie) ends up logged out without being redirected', async () => {
    installFakeApi({ 'POST /auth/refresh': () => unauthorized });
    renderApp(true, '/about');
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('guest at /about'));
    expect(getAccessToken()).toBeNull();
  });
});

describe('AuthProvider: login, logout and expiry', () => {
  beforeEach(() => {
    installFakeApi({
      'POST /auth/refresh': () => unauthorized,
      'POST /auth/login': () => ({ status: 200, data: { user: demo, accessToken: 'login-token' } }),
      'POST /auth/logout': () => ({ status: 204 }),
      'GET /businesses': () => unauthorized,
    });
  });

  it('login stores the token in memory and the user in state; logout clears both and goes home', async () => {
    const user = userEvent.setup();
    renderApp(false, '/about');
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('guest'));

    await user.click(screen.getByText('login'));
    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent('user:owner@jawab.demo'),
    );
    expect(getAccessToken()).toBe('login-token');

    await user.click(screen.getByText('logout'));
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('guest at /'));
    expect(getAccessToken()).toBeNull();
  });

  it('when a refresh fails mid-session, auth state is cleared and the user goes to /login with a return-to', async () => {
    const user = userEvent.setup();
    renderApp(false, '/app/inbox');
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('guest'));
    await user.click(screen.getByText('login'));
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('user:'));

    await http.get('/businesses').catch(() => undefined); // 401, then refresh fails

    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent('guest at /login from /app/inbox'),
    );
    expect(getAccessToken()).toBeNull();
  });
});
