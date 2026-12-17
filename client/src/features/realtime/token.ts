import { refreshAccessToken } from '../../api/http';
import { getMe } from '../../api/auth';
import { getAccessToken } from '../../lib/tokenStore';

const SKEW_MS = 30_000;

/** The `exp` claim in ms, or null. Read only to decide when to refresh; the server verifies the token. */
export function tokenExpiryMs(token: string | null): number | null {
  if (!token) return null;
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * The token for the next connection attempt. Called on EVERY attempt, including automatic
 * reconnects, so a socket that dropped after its token expired never retries with the old one.
 * A token that is missing or about to expire is replaced through the normal refresh (one shared
 * in-flight request). If that fails, a normal API call is made so the usual "session expired"
 * handling runs (log out and go to the login page) instead of retrying forever.
 */
export async function freshAccessToken(now: () => number = Date.now): Promise<string> {
  const current = getAccessToken();
  const exp = tokenExpiryMs(current);
  if (current && exp !== null && exp - now() > SKEW_MS) return current;
  try {
    return await refreshAccessToken();
  } catch {
    void getMe().catch(() => undefined);
    return '';
  }
}
