import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test/fakeApi';
import { clearAccessToken, setAccessToken } from '../../lib/tokenStore';
import { freshAccessToken, tokenExpiryMs } from './token';

const jwt = (expSeconds: number) => {
  const b64 = (o: object) =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64({ exp: expSeconds })}.sig`;
};
const NOW = 1_800_000_000_000;

beforeEach(() => clearAccessToken());
afterEach(() => clearAccessToken());

describe('tokenExpiryMs', () => {
  it('reads exp, and says null for anything else', () => {
    expect(tokenExpiryMs(jwt(1_800_000_900))).toBe(1_800_000_900_000);
    for (const bad of [
      null,
      '',
      'abc',
      'a.b.c',
      'a.!!!.c',
      `x.${btoa('{"exp":"soon"}')}.y`,
      `x.${btoa('[]')}.y`,
    ]) {
      expect(tokenExpiryMs(bad)).toBeNull();
    }
  });
});

describe('freshAccessToken', () => {
  it('keeps a token that is good for more than 30 more seconds, and does not call the API', async () => {
    const api = installFakeApi({});
    const token = jwt(NOW / 1000 + 600);
    setAccessToken(token);
    expect(await freshAccessToken(() => NOW)).toBe(token);
    expect(api.calls).toEqual([]);
  });

  it.each([
    ['about to expire', () => jwt(NOW / 1000 + 10)],
    ['expired', () => jwt(NOW / 1000 - 10)],
    ['unreadable', () => 'garbage'],
  ])('replaces a token that is %s through the normal refresh', async (_n, make) => {
    const api = installFakeApi({
      'POST /auth/refresh': () => ({ status: 200, data: { accessToken: 'renewed' } }),
    });
    setAccessToken(make());
    expect(await freshAccessToken(() => NOW)).toBe('renewed');
    expect(api.count('POST /auth/refresh')).toBe(1);
  });

  it('with no token at all it refreshes too (a reload that restored the session)', async () => {
    installFakeApi({
      'POST /auth/refresh': () => ({ status: 200, data: { accessToken: 'renewed' } }),
    });
    expect(await freshAccessToken(() => NOW)).toBe('renewed');
  });

  it('when the refresh fails it sends an empty token and makes a normal call so the session-expiry handling runs', async () => {
    const api = installFakeApi({
      'POST /auth/refresh': () => ({
        status: 401,
        data: { error: { code: 'UNAUTHENTICATED', message: 'no' } },
      }),
      'GET /auth/me': () => ({ status: 401, data: {} }),
    });
    expect(await freshAccessToken(() => NOW)).toBe('');
    await vi.waitFor(() => expect(api.count('GET /auth/me')).toBe(1));
  });
});
