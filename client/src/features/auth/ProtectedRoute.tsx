import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { PageLoading } from '../../components/PageLoading';
import { ForbiddenPage } from '../../pages/ForbiddenPage';
import type { Role } from '../../types/api';
import { useAuth } from './useAuth';

interface ProtectedRouteProps {
  /** If omitted, any logged-in user is allowed. */
  allowedRoles?: Role[];
  /** Use as a wrapper, or leave empty to use as a layout route (renders nested routes). */
  children?: ReactNode;
}

// UI convenience only: the API enforces the same rules on the server.
export function ProtectedRoute({ allowedRoles, children }: ProtectedRouteProps) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  // Wait for the silent session restore, or a logged-in user would flash to /login on reload.
  if (isLoading) return <PageLoading />;

  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;

  if (allowedRoles && !allowedRoles.includes(user.role)) return <ForbiddenPage />;

  return children ?? <Outlet />;
}
