import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import * as authApi from '../../api/auth';
import { setPasswordChangeRequiredHandler, setSessionExpiredHandler } from '../../api/http';
import { clearAccessToken, setAccessToken } from '../../lib/tokenStore';
import type { User } from '../../types/api';
import { AuthContext, type AuthContextValue } from './AuthContext';
import { restoreSession } from './session';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const locationRef = useRef(location);
  useEffect(() => {
    locationRef.current = location;
  }, [location]);

  // Restore the session on app start. restoreSession() is cached, so StrictMode's second
  // effect run waits on the same promise; `active` only stops the stale first run setting state.
  useEffect(() => {
    let active = true;
    void restoreSession().then((restored) => {
      if (!active) return;
      setUser(restored);
      setIsLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  // When a refresh fails mid-session, drop everything and send the user to log in again,
  // remembering where they were.
  useEffect(() => {
    setSessionExpiredHandler(() => {
      setUser(null);
      queryClient.clear();
      navigate('/login', { replace: true, state: { from: locationRef.current } });
    });
    return () => setSessionExpiredHandler(null);
  }, [navigate, queryClient]);

  // The API told us a temporary password is still in use: mark the user and go to the change
  // page (remembering where they were), unless they are already there.
  useEffect(() => {
    setPasswordChangeRequiredHandler(() => {
      setUser((current) =>
        current && !current.mustChangePassword ? { ...current, mustChangePassword: true } : current,
      );
      if (locationRef.current.pathname === '/change-password') return;
      navigate('/change-password', { replace: true, state: { from: locationRef.current } });
    });
    return () => setPasswordChangeRequiredHandler(null);
  }, [navigate]);

  const startSession = useCallback(
    (result: { user: User; accessToken: string }) => {
      queryClient.clear(); // never show the previous account's cached data
      setAccessToken(result.accessToken);
      setUser(result.user);
      return result.user;
    },
    [queryClient],
  );

  const login = useCallback(
    async (email: string, password: string) =>
      startSession(await authApi.login({ email, password })),
    [startSession],
  );

  const register = useCallback(
    async (input: authApi.RegisterAgencyInput) => startSession(await authApi.registerAgency(input)),
    [startSession],
  );

  const changePassword = useCallback(
    async (input: authApi.ChangePasswordInput) => startSession(await authApi.changePassword(input)),
    [startSession],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      // Even if the request fails, this browser forgets the session.
      clearAccessToken();
      setUser(null);
      queryClient.clear();
      navigate('/', { replace: true });
    }
  }, [navigate, queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({ user, isLoading, login, register, changePassword, logout }),
    [user, isLoading, login, register, changePassword, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
