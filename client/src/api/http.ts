import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { clearAccessToken, getAccessToken, setAccessToken } from '../lib/tokenStore';
import type { ApiErrorBody } from '../types/api';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Never try refresh-and-retry for this request (login, register, refresh, logout). */
    skipAuthRefresh?: boolean;
    /** Internal: set once a request has been retried after a refresh. */
    _retried?: boolean;
  }
}

// Relative by default (same-origin: Vite proxy in dev, Vercel rewrite in production).
export const http = axios.create({
  baseURL: `${import.meta.env.VITE_API_URL ?? ''}/api/v1`,
  withCredentials: true,
});

http.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) config.headers.set('Authorization', `Bearer ${token}`);
  return config;
});

// --- Single-flight refresh -------------------------------------------------------------
// Refresh tokens rotate, so two refreshes in parallel would make the second one look like a
// replay. Every caller therefore shares ONE in-flight promise.
let inFlightRefresh: Promise<string> | null = null;

export function refreshAccessToken(): Promise<string> {
  if (!inFlightRefresh) {
    const request = http
      .post<{ accessToken: string }>('/auth/refresh', null, { skipAuthRefresh: true })
      .then((res) => {
        setAccessToken(res.data.accessToken);
        return res.data.accessToken;
      })
      .finally(() => {
        inFlightRefresh = null;
      });
    inFlightRefresh = request;
  }
  return inFlightRefresh;
}

// --- Session expiry ----------------------------------------------------------------------
// AuthProvider registers this so the HTTP layer can say "you are logged out" without
// importing React code.
let sessionExpiredHandler: (() => void) | null = null;
let lastReportedRefresh: Promise<string> | null = null;

export function setSessionExpiredHandler(handler: (() => void) | null): void {
  sessionExpiredHandler = handler;
}

function reportSessionExpired(failedRefresh: Promise<string>): void {
  // Parallel requests all await the same failed refresh; report it exactly once.
  if (lastReportedRefresh === failedRefresh) return;
  lastReportedRefresh = failedRefresh;
  clearAccessToken();
  sessionExpiredHandler?.();
}

// --- Password change required ------------------------------------------------------------
// The API answers 403 PASSWORD_CHANGE_REQUIRED to every call except me / change-password while
// a temporary password is still in use. AuthProvider registers a handler that sends the user to
// the change-password page, whichever request happened to notice first.
let passwordChangeRequiredHandler: (() => void) | null = null;

export function setPasswordChangeRequiredHandler(handler: (() => void) | null): void {
  passwordChangeRequiredHandler = handler;
}

http.interceptors.response.use(undefined, async (error: AxiosError<ApiErrorBody>) => {
  if (
    error.response?.status === 403 &&
    error.response.data?.error?.code === 'PASSWORD_CHANGE_REQUIRED'
  ) {
    passwordChangeRequiredHandler?.();
    throw error;
  }

  const original = error.config as InternalAxiosRequestConfig | undefined;
  const isUnauthorized = error.response?.status === 401;

  // The refresh call itself (and login/register/logout) is never intercepted, and a request
  // is retried at most once, so this can never loop.
  if (!isUnauthorized || !original || original.skipAuthRefresh || original._retried) {
    throw error;
  }
  original._retried = true;

  const refresh = refreshAccessToken();
  try {
    await refresh;
  } catch {
    reportSessionExpired(refresh);
    throw error;
  }
  return http(original); // the request interceptor attaches the new token
});
