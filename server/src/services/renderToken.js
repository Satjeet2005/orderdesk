import crypto from 'node:crypto';
import { env } from '../config/env.js';

// Anti-bot timing without trusting the browser. GET /public/forms/:key hands out a signed token
// holding the form key and the time it was issued; the submission sends it back and the SERVER
// measures the gap. A client-supplied "renderedAt" would be trivially forged.
//
// Honest limit: this stops bots that post instantly or forge timestamps. A bot that fetches the
// form, waits 3 seconds and posts is not stopped by timing alone (rate limits and the honeypot
// are the other layers).

export const MIN_RENDER_GAP_MS = 3000;
export const MAX_RENDER_AGE_MS = 12 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5000;
const VERSION = 'v1';

// A separate key per purpose: when FORM_TOKEN_SECRET is unset the key is derived from the JWT
// secret with a domain label, so a render token can never be mistaken for any other signature.
const secretKey = () =>
  env.FORM_TOKEN_SECRET ??
  crypto.createHmac('sha256', env.JWT_ACCESS_SECRET).update('jawab:form-render-token:v1').digest();

const sign = (payload) =>
  crypto.createHmac('sha256', secretKey()).update(`${VERSION}.${payload}`).digest('base64url');

export function issueRenderToken(formKey, now = new Date()) {
  const payload = Buffer.from(
    JSON.stringify({
      k: formKey,
      t: now.getTime(),
      n: crypto.randomBytes(8).toString('base64url'),
    }),
  ).toString('base64url');
  return `${VERSION}.${payload}.${sign(payload)}`;
}

/**
 * @returns {{ status: 'ok', ageMs: number, tooFast: boolean }
 *   | { status: 'invalid' } | { status: 'expired' }}
 * `invalid`: malformed, forged, signed for another form, or from the future.
 */
export function checkRenderToken(token, formKey, now = new Date()) {
  if (typeof token !== 'string' || token.length > 400) return { status: 'invalid' };
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== VERSION) return { status: 'invalid' };
  const [, payload, signature] = parts;

  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    return { status: 'invalid' };
  }

  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return { status: 'invalid' };
  }
  if (data?.k !== formKey || !Number.isFinite(data.t)) return { status: 'invalid' };

  const ageMs = now.getTime() - data.t;
  if (ageMs < -CLOCK_SKEW_MS) return { status: 'invalid' };
  if (ageMs > MAX_RENDER_AGE_MS) return { status: 'expired' };
  return { status: 'ok', ageMs, tooFast: ageMs < MIN_RENDER_GAP_MS };
}
