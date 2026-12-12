import type { Role } from '../../types/api';

// Where each role lands after logging in when there is no (valid) return-to location.
export function defaultRouteForRole(role: Role): string {
  return role === 'agency_admin' ? '/app/agency' : '/app/inbox';
}

const SAME_ORIGIN_BASE = 'http://app.invalid';

function toCandidate(from: unknown): string | null {
  if (typeof from === 'string') return from;
  if (from && typeof from === 'object') {
    const { pathname, search = '', hash = '' } = from as Record<string, unknown>;
    if (typeof pathname === 'string' && typeof search === 'string' && typeof hash === 'string') {
      return pathname + search + hash;
    }
  }
  return null;
}

// Backslashes and control characters (tab, newline...) are treated by browsers as parts of a
// different URL ("/\evil.com" and "/<tab>/evil.com" both end up as "//evil.com").
const hasUnsafeCharacter = (value: string) =>
  [...value].some((ch) => ch === '\\' || ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f);

/**
 * Accepts a return-to location (a Location object or a string) only if it is a plain
 * same-site path. Anything else (absolute URLs, "//host", "/\host", "javascript:", ...)
 * returns `fallback`, so a crafted return-to can never become an open redirect.
 */
export function getSafeRedirect(from: unknown, fallback: string): string {
  const candidate = toCandidate(from);
  if (!candidate) return fallback;

  // Exactly one leading slash: "//host" is protocol-relative, "https:" etc. do not start with "/".
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return fallback;
  if (hasUnsafeCharacter(candidate)) return fallback;

  // Belt and braces: it must still resolve to our own origin.
  try {
    if (new URL(candidate, SAME_ORIGIN_BASE).origin !== SAME_ORIGIN_BASE) return fallback;
  } catch {
    return fallback;
  }

  // Never send a freshly logged-in user back to the login or register page.
  const path = candidate.split(/[?#]/)[0];
  if (path === '/login' || path === '/register' || path === '/change-password') return fallback;

  return candidate;
}
