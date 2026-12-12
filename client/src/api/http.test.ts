import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken, getAccessToken, setAccessToken } from '../lib/tokenStore';
import { delay, installFakeApi } from '../test/fakeApi';
import { login } from './auth';
import { http, setSessionExpiredHandler } from './http';

const FRESH = 'fresh-token';

// A protected endpoint that only accepts the freshly refreshed token.
const protectedEndpoint = (config: { headers: { get(name: string): unknown } }) =>
  config.headers.get('Authorization') === `Bearer ${FRESH}`
    ? { status: 200, data: { ok: true } }
    : { status: 401, data: { error: { code: 'UNAUTHENTICATED', message: 'expired' } } };

const refreshOk = async () => {
  await delay(20); // keep the refresh in flight long enough for parallel callers to pile up
  return { status: 200, data: { accessToken: FRESH } };
};
const refreshFails = async () => {
  await delay(20);
  return { status: 401, data: { error: { code: 'UNAUTHENTICATED', message: 'no session' } } };
};

beforeEach(() => {
  setAccessToken('stale-token');
});
afterEach(() => {
  clearAccessToken();
  setSessionExpiredHandler(null);
});

describe('request interceptor', () => {
  it('sends the in-memory token as a Bearer header, and nothing when logged out', async () => {
    const seen: unknown[] = [];
    installFakeApi({
      'GET /ping': (config) => {
        seen.push(config.headers.get('Authorization'));
        return { status: 200, data: {} };
      },
    });
    await http.get('/ping');
    clearAccessToken();
    await http.get('/ping');
    expect(seen).toEqual(['Bearer stale-token', undefined]);
  });

  it('never writes the token to web storage', async () => {
    installFakeApi({
      'POST /auth/login': () => ({
        status: 200,
        data: { user: { id: '1' }, accessToken: 'secret-token' },
      }),
    });
    await login({ email: 'a@b.com', password: 'x' });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});

describe('single-flight refresh', () => {
  it('two parallel 401s trigger exactly ONE refresh and both requests then succeed', async () => {
    const api = installFakeApi({
      'GET /orders/mine': protectedEndpoint,
      'GET /menu': protectedEndpoint,
      'POST /auth/refresh': refreshOk,
    });

    const [a, b] = await Promise.all([http.get('/orders/mine'), http.get('/menu')]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(api.count('POST /auth/refresh')).toBe(1);
    // Each request: first attempt (401) plus exactly one retry.
    expect(api.count('GET /orders/mine')).toBe(2);
    expect(api.count('GET /menu')).toBe(2);
    expect(getAccessToken()).toBe(FRESH);
  });

  it('many parallel 401s still share one refresh', async () => {
    const api = installFakeApi({
      'GET /orders/mine': protectedEndpoint,
      'POST /auth/refresh': refreshOk,
    });
    const results = await Promise.all(Array.from({ length: 6 }, () => http.get('/orders/mine')));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(api.count('POST /auth/refresh')).toBe(1);
  });

  it('a later 401 starts a new refresh (the in-flight promise is released)', async () => {
    const api = installFakeApi({
      'GET /orders/mine': protectedEndpoint,
      'POST /auth/refresh': refreshOk,
    });
    await http.get('/orders/mine');
    setAccessToken('stale-again');
    await http.get('/orders/mine');
    expect(api.count('POST /auth/refresh')).toBe(2);
  });

  it('retries a request at most once: a second 401 is returned, not looped', async () => {
    const api = installFakeApi({
      'GET /orders/mine': () => ({ status: 401, data: {} }), // rejects even the fresh token
      'POST /auth/refresh': refreshOk,
    });
    await expect(http.get('/orders/mine')).rejects.toMatchObject({ response: { status: 401 } });
    expect(api.count('GET /orders/mine')).toBe(2);
    expect(api.count('POST /auth/refresh')).toBe(1);
  });
});

describe('when the refresh fails', () => {
  it('clears auth state, reports session expiry ONCE for parallel requests, and rejects them', async () => {
    const onExpired = vi.fn();
    setSessionExpiredHandler(onExpired);
    const api = installFakeApi({
      'GET /orders/mine': protectedEndpoint,
      'GET /menu': protectedEndpoint,
      'GET /auth/me': protectedEndpoint,
      'POST /auth/refresh': refreshFails,
    });

    const results = await Promise.allSettled([
      http.get('/orders/mine'),
      http.get('/menu'),
      http.get('/auth/me'),
    ]);

    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(api.count('POST /auth/refresh')).toBe(1); // the refresh call itself is not retried
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
  });

  it('a later failed refresh is reported again (once per failure)', async () => {
    const onExpired = vi.fn();
    setSessionExpiredHandler(onExpired);
    installFakeApi({
      'GET /orders/mine': protectedEndpoint,
      'POST /auth/refresh': refreshFails,
    });
    await http.get('/orders/mine').catch(() => undefined);
    setAccessToken('stale');
    await http.get('/orders/mine').catch(() => undefined);
    expect(onExpired).toHaveBeenCalledTimes(2);
  });
});

describe('auth endpoints are never intercepted', () => {
  it('a wrong-password 401 on login does not trigger a refresh or a logout redirect', async () => {
    const onExpired = vi.fn();
    setSessionExpiredHandler(onExpired);
    const api = installFakeApi({
      'POST /auth/login': () => ({
        status: 401,
        data: { error: { code: 'UNAUTHENTICATED', message: 'Invalid email or password' } },
      }),
      'POST /auth/refresh': refreshOk,
    });
    await expect(login({ email: 'a@b.com', password: 'wrong' })).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(api.count('POST /auth/refresh')).toBe(0);
    expect(onExpired).not.toHaveBeenCalled();
  });
});
