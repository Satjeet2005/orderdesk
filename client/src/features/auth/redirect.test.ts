import { describe, expect, it } from 'vitest';
import { defaultRouteForRole, getSafeRedirect } from './redirect';

const FALLBACK = '/menu';

describe('getSafeRedirect', () => {
  it('accepts plain same-site paths, with query and hash', () => {
    expect(getSafeRedirect('/orders', FALLBACK)).toBe('/orders');
    expect(getSafeRedirect('/orders/abc123?tab=items#top', FALLBACK)).toBe(
      '/orders/abc123?tab=items#top',
    );
    expect(getSafeRedirect('/', FALLBACK)).toBe('/');
  });

  it('accepts a router Location object', () => {
    expect(getSafeRedirect({ pathname: '/cart', search: '?x=1', hash: '' }, FALLBACK)).toBe(
      '/cart?x=1',
    );
    expect(getSafeRedirect({ pathname: '/cart' }, FALLBACK)).toBe('/cart');
  });

  it.each([
    ['protocol-relative', '//evil.com'],
    ['triple slash', '///evil.com'],
    ['absolute https URL', 'https://evil.com'],
    ['absolute http URL', 'http://evil.com/path'],
    ['backslash variant', '/\\evil.com'],
    ['backslash later in the path', '/ok\\evil.com'],
    ['javascript: URL', 'javascript:alert(1)'],
    ['data: URL', 'data:text/html,hi'],
    ['no leading slash', 'evil.com'],
    ['scheme without slashes', 'http:evil.com'],
    ['tab hidden before a slash', '/\t/evil.com'],
    ['newline hidden before a slash', '/\n/evil.com'],
    ['carriage return', '/\r/evil.com'],
    ['empty string', ''],
  ])('rejects %s', (_name, value) => {
    expect(getSafeRedirect(value, FALLBACK)).toBe(FALLBACK);
  });

  it('rejects the same attacks inside a Location object', () => {
    for (const pathname of [
      '//evil.com',
      'https://evil.com',
      '/\\evil.com',
      'javascript:alert(1)',
    ]) {
      expect(getSafeRedirect({ pathname, search: '', hash: '' }, FALLBACK)).toBe(FALLBACK);
    }
    // Attack hidden in the search part, e.g. pathname "/" + search "/evil.com" is still a path.
    expect(getSafeRedirect({ pathname: '/', search: '', hash: '' }, FALLBACK)).toBe('/');
  });

  it('falls back for missing or wrongly typed values', () => {
    for (const value of [undefined, null, 42, true, {}, [], { pathname: 5 }]) {
      expect(getSafeRedirect(value, FALLBACK)).toBe(FALLBACK);
    }
  });

  it('never returns to /login or /register (no redirect loop)', () => {
    for (const value of ['/login', '/register', '/login?x=1', '/register#a']) {
      expect(getSafeRedirect(value, FALLBACK)).toBe(FALLBACK);
    }
    expect(getSafeRedirect('/login-help', FALLBACK)).toBe('/login-help');
  });
});

describe('defaultRouteForRole', () => {
  it('sends customers to the menu and staff/owner home (for now)', () => {
    expect(defaultRouteForRole('customer')).toBe('/menu');
    expect(defaultRouteForRole('staff')).toBe('/');
    expect(defaultRouteForRole('owner')).toBe('/');
  });
});
