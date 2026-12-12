import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Role, User } from '../../types/api';
import { AuthContext, type AuthContextValue } from './AuthContext';
import { ProtectedRoute } from './ProtectedRoute';

const makeUser = (role: Role, mustChangePassword = false): User => ({
  id: '1',
  name: 'Test',
  email: 't@example.com',
  role,
  agencyId: 'a1',
  businessId: role === 'agency_admin' ? null : 'b1',
  mustChangePassword,
  isDemoAccount: false,
});

function authValue(user: User | null, isLoading = false): AuthContextValue {
  return {
    user,
    isLoading,
    login: vi.fn(),
    register: vi.fn(),
    changePassword: vi.fn(),
    logout: vi.fn(),
  };
}

// Shows where a redirect to /login came from.
function LoginProbe() {
  const location = useLocation();
  const from = (location.state as { from?: { pathname: string; search: string } } | null)?.from;
  return <p>login page, from: {from ? `${from.pathname}${from.search}` : 'nowhere'}</p>;
}

function renderAt(path: string, auth: AuthContextValue, element: ReactNode) {
  return render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<LoginProbe />} />
          <Route path="/change-password" element={<p>change password page</p>} />
          <Route path="/secret" element={element} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

describe('ProtectedRoute', () => {
  it('shows a loading state, and neither the page nor a redirect, while the session restores', () => {
    renderAt(
      '/secret',
      authValue(null, true),
      <ProtectedRoute>
        <p>secret content</p>
      </ProtectedRoute>,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/loading/i);
    expect(screen.queryByText('secret content')).not.toBeInTheDocument();
    expect(screen.queryByText(/login page/)).not.toBeInTheDocument();
  });

  it('redirects a guest to /login and remembers where they were going', () => {
    renderAt(
      '/secret?tab=2',
      authValue(null),
      <ProtectedRoute>
        <p>secret content</p>
      </ProtectedRoute>,
    );
    expect(screen.getByText('login page, from: /secret?tab=2')).toBeInTheDocument();
    expect(screen.queryByText('secret content')).not.toBeInTheDocument();
  });

  it('denies a logged-in user whose role is not allowed (no redirect, no content)', () => {
    renderAt(
      '/secret',
      authValue(makeUser('business_staff')),
      <ProtectedRoute allowedRoles={['agency_admin']}>
        <p>secret content</p>
      </ProtectedRoute>,
    );
    expect(screen.getByRole('heading', { name: /don.t have access/i })).toBeInTheDocument();
    expect(screen.queryByText('secret content')).not.toBeInTheDocument();
    expect(screen.queryByText(/login page/)).not.toBeInTheDocument();
  });

  it('renders the page for an allowed role', () => {
    renderAt(
      '/secret',
      authValue(makeUser('agency_admin')),
      <ProtectedRoute allowedRoles={['agency_admin']}>
        <p>secret content</p>
      </ProtectedRoute>,
    );
    expect(screen.getByText('secret content')).toBeInTheDocument();
  });

  it('allows any logged-in user when no roles are given, and any of several listed roles', () => {
    const { unmount } = renderAt(
      '/secret',
      authValue(makeUser('business_owner')),
      <ProtectedRoute>
        <p>secret content</p>
      </ProtectedRoute>,
    );
    expect(screen.getByText('secret content')).toBeInTheDocument();
    unmount();

    renderAt(
      '/secret',
      authValue(makeUser('business_staff')),
      <ProtectedRoute allowedRoles={['business_staff', 'business_owner']}>
        <p>secret content</p>
      </ProtectedRoute>,
    );
    expect(screen.getByText('secret content')).toBeInTheDocument();
  });

  it('works as a layout route that renders nested routes', () => {
    render(
      <AuthContext.Provider value={authValue(makeUser('agency_admin'))}>
        <MemoryRouter initialEntries={['/app/today']}>
          <Routes>
            <Route element={<ProtectedRoute allowedRoles={['agency_admin']} />}>
              <Route path="/app/today" element={<p>today page</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>,
    );
    expect(screen.getByText('today page')).toBeInTheDocument();
  });

  it('sends a user with a temporary password to /change-password instead of the page', () => {
    renderAt(
      '/secret',
      authValue(makeUser('business_owner', true)),
      <ProtectedRoute>
        <p>secret content</p>
      </ProtectedRoute>,
    );
    expect(screen.getByText('change password page')).toBeInTheDocument();
    expect(screen.queryByText('secret content')).not.toBeInTheDocument();
  });

  it('lets the change-password page itself render in that state', () => {
    renderAt(
      '/secret',
      authValue(makeUser('business_owner', true)),
      <ProtectedRoute allowPasswordChangePending>
        <p>secret content</p>
      </ProtectedRoute>,
    );
    expect(screen.getByText('secret content')).toBeInTheDocument();
  });
});
