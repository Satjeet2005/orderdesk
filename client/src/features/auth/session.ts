import { getMe } from '../../api/auth';
import { refreshAccessToken } from '../../api/http';
import { clearAccessToken } from '../../lib/tokenStore';
import type { User } from '../../types/api';

let restorePromise: Promise<User | null> | null = null;

// One silent attempt to restore the session from the refresh cookie when the app starts.
// Cached at module level so React StrictMode's double-run of effects (dev only) shares one
// attempt instead of refreshing twice. A failure just means "not logged in": it is not an
// error and does not redirect (guests may browse the menu).
export function restoreSession(): Promise<User | null> {
  restorePromise ??= (async () => {
    try {
      await refreshAccessToken();
      return await getMe();
    } catch {
      clearAccessToken();
      return null;
    }
  })();
  return restorePromise;
}

// Tests only: lets each test start from a fresh app start.
export function resetSessionRestore(): void {
  restorePromise = null;
}
