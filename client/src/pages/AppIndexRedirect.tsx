import { Navigate } from 'react-router-dom';
import { defaultRouteForRole } from '../features/auth/redirect';
import { useAuth } from '../features/auth/useAuth';

// /app sends admins to the agency view and everyone else to the inbox.
export function AppIndexRedirect() {
  const { user } = useAuth();
  if (!user) return null; // ProtectedRoute has already handled guests
  return <Navigate to={defaultRouteForRole(user.role)} replace />;
}
