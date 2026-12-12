import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthProvider } from '../features/auth/AuthProvider';
import { ProtectedRoute } from '../features/auth/ProtectedRoute';
import { resetSessionRestore } from '../features/auth/session';
import { ToastProvider } from '../features/toast/ToastProvider';
import { clearAccessToken } from '../lib/tokenStore';
import { installFakeApi, type FakeHandler } from '../test/fakeApi';
import type { Role, User } from '../types/api';
import { ChangePasswordPage } from './ChangePasswordPage';

const makeUser = (role: Role, mustChangePassword: boolean): User => ({
  id: 'u1',
  name: 'Olivia Owner',
  email: 'owner@example.com',
  role,
  agencyId: 'a1',
  businessId: role === 'agency_admin' ? null : 'b1',
  mustChangePassword,
  isDemoAccount: false,
});
const errorBody = (code: string, message: string, details?: unknown) => ({
  error: { code, message, details },
});
const pending = errorBody('PASSWORD_CHANGE_REQUIRED', 'You must change your password first.');

function Landed() {
  const { pathname } = useLocation();
  return <p data-testid="landed">{pathname}</p>;
}

function renderApp(path: string) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              <Route
                path="/change-password"
                element={
                  <ProtectedRoute allowPasswordChangePending>
                    <ChangePasswordPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/app" element={<ProtectedRoute />}>
                <Route path="inbox" element={<p>inbox page</p>} />
                <Route path="agency" element={<Landed />} />
              </Route>
              <Route path="*" element={<Landed />} />
            </Routes>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const session = (user: User) => ({
  'POST /auth/refresh': () => ({ status: 200, data: { accessToken: 'tok' } }),
  'GET /auth/me': () => ({ status: 200, data: { user } }),
});

beforeEach(() => {
  resetSessionRestore();
  clearAccessToken();
});

const current = () => screen.getByLabelText('Current password');
const next = () => screen.getByLabelText('New password');
const submit = () => screen.getByRole('button', { name: /^change password$/i });

describe('forced password change', () => {
  it('a user with a temporary password is redirected from /app to /change-password', async () => {
    installFakeApi(session(makeUser('business_owner', true)));
    renderApp('/app/inbox');
    expect(
      await screen.findByRole('heading', { name: 'Change your password' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('inbox page')).not.toBeInTheDocument();
    expect(screen.getByText(/temporary password/i)).toBeInTheDocument();
  });

  it('the page itself is reachable in that state', async () => {
    installFakeApi(session(makeUser('business_owner', true)));
    renderApp('/change-password');
    expect(await screen.findByLabelText('Current password')).toBeInTheDocument();
  });

  it('a normal user is not redirected away from /app', async () => {
    installFakeApi(session(makeUser('business_owner', false)));
    renderApp('/app/inbox');
    expect(await screen.findByText('inbox page')).toBeInTheDocument();
  });

  it('a PASSWORD_CHANGE_REQUIRED answer from ANY api call sends the user to /change-password', async () => {
    // The session looks normal (flag false), then an API call answers 403 PASSWORD_CHANGE_REQUIRED.
    const user = makeUser('business_owner', false);
    const api = installFakeApi({
      ...session(user),
      'GET /leads': () => ({ status: 403, data: pending }),
    });
    const { http } = await import('../api/http');
    renderApp('/app/inbox');
    await screen.findByText('inbox page');
    await expect(http.get('/leads')).rejects.toBeTruthy();
    expect(
      await screen.findByRole('heading', { name: 'Change your password' }),
    ).toBeInTheDocument();
    expect(api.count('GET /leads')).toBe(1);
  });
});

describe('ChangePasswordPage', () => {
  const setup = async (
    role: Role = 'business_owner',
    handlers: Record<string, FakeHandler> = {},
    path = '/change-password',
  ) => {
    const api = installFakeApi({ ...session(makeUser(role, true)), ...handlers });
    const user = userEvent.setup();
    renderApp(path);
    await screen.findByLabelText('Current password');
    return { api, user };
  };

  it('has labelled password fields with the right autocomplete values', async () => {
    await setup();
    expect(current()).toHaveAttribute('autocomplete', 'current-password');
    expect(next()).toHaveAttribute('autocomplete', 'new-password');
    expect(current()).toHaveAttribute('type', 'password');
  });

  it('validates with the registration rules before calling the server', async () => {
    const { api, user } = await setup();
    await user.click(submit());
    expect(current()).toHaveAttribute('aria-invalid', 'true');
    await user.type(current(), 'Temp-pass-123');
    await user.type(next(), 'abcdefgh');
    await user.click(submit());
    expect(screen.getByText('Password must contain a number')).toBeInTheDocument();
    expect(api.count('POST /auth/change-password')).toBe(0);
  });

  it('rejects a new password equal to the current one', async () => {
    const { api, user } = await setup();
    await user.type(current(), 'Passw0rd123');
    await user.type(next(), 'Passw0rd123');
    await user.click(submit());
    expect(next()).toHaveAttribute('aria-invalid', 'true');
    expect(api.count('POST /auth/change-password')).toBe(0);
  });

  it('on success: sends both passwords, shows a toast, then continues to the app', async () => {
    let body: unknown;
    const { user } = await setup('business_owner', {
      'POST /auth/change-password': (config) => {
        body = JSON.parse(config.data as string);
        return {
          status: 200,
          data: { user: makeUser('business_owner', false), accessToken: 'tok2' },
        };
      },
    });
    await user.type(current(), 'Temp-pass-123');
    await user.type(next(), 'Passw0rd123');
    await user.click(submit());
    expect(await screen.findByText('inbox page')).toBeInTheDocument();
    expect(body).toEqual({ currentPassword: 'Temp-pass-123', newPassword: 'Passw0rd123' });
    expect(screen.getByRole('status')).toHaveTextContent('Success: Password changed.');
  });

  it('an admin continues to /app/agency', async () => {
    const { user } = await setup('agency_admin', {
      'POST /auth/change-password': () => ({
        status: 200,
        data: { user: makeUser('agency_admin', false), accessToken: 'tok2' },
      }),
    });
    await user.type(current(), 'Temp-pass-123');
    await user.type(next(), 'Passw0rd123');
    await user.click(submit());
    await waitFor(() => expect(screen.getByTestId('landed')).toHaveTextContent('/app/agency'));
  });

  it('a wrong current password (400) is shown on the current password field', async () => {
    const { user } = await setup('business_owner', {
      'POST /auth/change-password': () => ({
        status: 400,
        data: errorBody('VALIDATION_ERROR', 'Request validation failed', [
          { path: 'body.currentPassword', message: 'Current password is incorrect' },
        ]),
      }),
    });
    await user.type(current(), 'Wrong-pass-1');
    await user.type(next(), 'Passw0rd123');
    await user.click(submit());
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
    expect(current()).toHaveAttribute('aria-invalid', 'true');
    expect(current()).toHaveFocus();
    expect(next()).toHaveAttribute('aria-invalid', 'false');
  });

  it('a demo account refusal (403) shows a form-level alert', async () => {
    const { user } = await setup('business_owner', {
      'POST /auth/change-password': () => ({
        status: 403,
        data: errorBody('FORBIDDEN', 'Demo accounts cannot change their password.'),
      }),
    });
    await user.type(current(), 'Demo@1234');
    await user.type(next(), 'Passw0rd123');
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Demo accounts cannot change their password.',
    );
  });

  it('a server error shows a toast', async () => {
    const { user } = await setup('business_owner', {
      'POST /auth/change-password': () => ({
        status: 503,
        data: errorBody('INTERNAL', 'Service unavailable'),
      }),
    });
    await user.type(current(), 'Temp-pass-123');
    await user.type(next(), 'Passw0rd123');
    await user.click(submit());
    await waitFor(() => expect(document.body).toHaveTextContent('Error: Service unavailable'));
  });
});
