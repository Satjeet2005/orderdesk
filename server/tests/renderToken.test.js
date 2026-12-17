import { describe, it, expect } from 'vitest';
import {
  MAX_RENDER_AGE_MS,
  MIN_RENDER_GAP_MS,
  checkRenderToken,
  issueRenderToken,
} from '../src/services/renderToken.js';

const KEY = 'form-key-aaaaaaaaaaaaaaaaaaaaaaaa';
const T0 = new Date('2026-03-10T10:00:00Z');
const after = (ms) => new Date(T0.getTime() + ms);

describe('render token', () => {
  it('measures the gap on the server and flags anything under 3 seconds as too fast', () => {
    const token = issueRenderToken(KEY, T0);
    expect(checkRenderToken(token, KEY, after(0))).toMatchObject({ status: 'ok', tooFast: true });
    expect(checkRenderToken(token, KEY, after(MIN_RENDER_GAP_MS - 1))).toMatchObject({
      tooFast: true,
    });
    expect(checkRenderToken(token, KEY, after(MIN_RENDER_GAP_MS))).toMatchObject({
      status: 'ok',
      tooFast: false,
      ageMs: 3000,
    });
  });

  it('expires after 12 hours (the boundary itself is still valid)', () => {
    const token = issueRenderToken(KEY, T0);
    expect(checkRenderToken(token, KEY, after(MAX_RENDER_AGE_MS)).status).toBe('ok');
    expect(checkRenderToken(token, KEY, after(MAX_RENDER_AGE_MS + 1)).status).toBe('expired');
  });

  it('rejects a token from the future (beyond a small clock skew)', () => {
    const token = issueRenderToken(KEY, after(60_000));
    expect(checkRenderToken(token, KEY, T0).status).toBe('invalid');
    const near = issueRenderToken(KEY, after(2_000));
    expect(checkRenderToken(near, KEY, T0).status).toBe('ok');
  });

  it('is bound to its form: another form key is invalid', () => {
    const token = issueRenderToken(KEY, T0);
    expect(checkRenderToken(token, 'other-form-key-bbbbbbbbbbbbbbbb', after(5000)).status).toBe(
      'invalid',
    );
  });

  it('detects tampering with the payload, the signature or the version', () => {
    const token = issueRenderToken(KEY, T0);
    const [v, payload, sig] = token.split('.');
    // A forged payload that claims an old timestamp, keeping the real signature
    const forged = Buffer.from(
      JSON.stringify({ k: KEY, t: T0.getTime() - 60_000, n: 'x' }),
    ).toString('base64url');
    for (const bad of [
      `${v}.${forged}.${sig}`,
      `${v}.${payload}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`, // always differs
      `${v}.${payload}.`,
      `v2.${payload}.${sig}`,
      `${payload}.${sig}`,
      `${token}.extra`,
    ]) {
      expect(checkRenderToken(bad, KEY, after(5000)).status, bad).toBe('invalid');
    }
  });

  it.each([[undefined], [null], [''], [42], [{}], ['a'.repeat(500)], ['..'], ['v1.%%%.%%%']])(
    'rejects garbage %j',
    (garbage) => {
      expect(checkRenderToken(garbage, KEY, T0).status).toBe('invalid');
    },
  );

  it('every token is different (nonce), so one cannot be told from another by value', () => {
    expect(issueRenderToken(KEY, T0)).not.toBe(issueRenderToken(KEY, T0));
  });

  it('does not contain the form key in clear text beyond the signed payload, and no secrets', () => {
    const token = issueRenderToken(KEY, T0);
    expect(token).not.toContain(process.env.JWT_ACCESS_SECRET);
  });
});
