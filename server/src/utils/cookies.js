import { env } from '../config/env.js';

export const REFRESH_COOKIE = 'refreshToken';

// Path matches the real mounted route (/api/v1/auth) so the browser actually sends it.
export function refreshCookieOptions({ isProduction, maxAgeDays }) {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/api/v1/auth',
    maxAge: maxAgeDays * 24 * 60 * 60 * 1000,
  };
}

const options = () =>
  refreshCookieOptions({
    isProduction: env.NODE_ENV === 'production',
    maxAgeDays: env.REFRESH_TOKEN_TTL_DAYS,
  });

export const setRefreshCookie = (res, token) => res.cookie(REFRESH_COOKIE, token, options());

export function clearRefreshCookie(res) {
  // clearCookie needs the same path/flags but must not receive maxAge.
  const { httpOnly, secure, sameSite, path } = options();
  res.clearCookie(REFRESH_COOKIE, { httpOnly, secure, sameSite, path });
}
