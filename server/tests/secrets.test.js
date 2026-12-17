import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import {
  decryptSecret,
  encryptSecret,
  parseKey,
  secretsConfigured,
  SecretsError,
} from '../src/services/secrets.js';
import { parseEnv } from '../src/config/env.js';

const keyA = crypto.randomBytes(32).toString('base64');
const keyB = crypto.randomBytes(32).toString('base64');
const fail = (fn) => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return null;
};

describe('round trip', () => {
  it('decrypts what it encrypted, for ASCII, Unicode and long secrets', () => {
    for (const secret of ['whsec_abc123', 'नमस्ते 🔑 secret', 'x'.repeat(5000)]) {
      expect(decryptSecret(encryptSecret(secret, { key: keyA }), { key: keyA })).toBe(secret);
    }
  });
  it('uses the test key from the environment by default', () => {
    expect(secretsConfigured()).toBe(true);
    expect(decryptSecret(encryptSecret('hello'))).toBe('hello');
  });
  it('the stored form is "v1:" plus iv, tag and ciphertext, and never contains the plaintext', () => {
    const stored = encryptSecret('super-secret-value', { key: keyA });
    const parts = stored.split(':');
    expect(parts[0]).toBe('v1');
    expect(parts).toHaveLength(4);
    expect(Buffer.from(parts[1], 'base64url')).toHaveLength(12);
    expect(Buffer.from(parts[2], 'base64url')).toHaveLength(16);
    expect(stored).not.toContain('super-secret-value');
  });
});

describe('IV uniqueness', () => {
  it('2,000 encryptions of the same secret all differ and never reuse an IV', () => {
    const ivs = new Set();
    const all = new Set();
    for (let i = 0; i < 2000; i += 1) {
      const stored = encryptSecret('same secret', { key: keyA });
      all.add(stored);
      ivs.add(stored.split(':')[1]);
    }
    expect(all.size).toBe(2000);
    expect(ivs.size).toBe(2000);
  });
});

describe('tamper detection and the wrong key', () => {
  const stored = encryptSecret('the webhook secret', { key: keyA });
  const flip = (text) => (text[0] === 'A' ? 'B' : 'A') + text.slice(1);

  it('a changed byte in the iv, the tag or the ciphertext fails with auth_failed', () => {
    const [v, iv, tag, body] = stored.split(':');
    for (const tampered of [
      [v, flip(iv), tag, body],
      [v, iv, flip(tag), body],
      [v, iv, tag, flip(body)],
    ]) {
      expect(fail(() => decryptSecret(tampered.join(':'), { key: keyA }))).toMatchObject({
        code: 'auth_failed',
      });
    }
  });

  it('every single-character change anywhere in the value is rejected, never decrypted to something else', () => {
    for (let i = 3; i < stored.length; i += 1) {
      const c = stored[i];
      if (c === ':') continue;
      const swapped = stored.slice(0, i) + (c === 'A' ? 'B' : 'A') + stored.slice(i + 1);
      const result = fail(() => decryptSecret(swapped, { key: keyA }));
      expect(result, `position ${i}`).toBeInstanceOf(SecretsError);
    }
  });

  it('a non-canonical base64url spelling of the same tag bytes is rejected (one stored form per secret)', () => {
    const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const [v, iv, tag, body] = stored.split(':');
    const last = tag[tag.length - 1];
    const twin = ALPHABET[ALPHABET.indexOf(last) ^ 1]; // differs only in the unused trailing bits
    const same = Buffer.from(tag.slice(0, -1) + twin, 'base64url');
    expect(same.equals(Buffer.from(tag, 'base64url'))).toBe(true); // really the same 16 bytes
    expect(
      fail(() => decryptSecret([v, iv, tag.slice(0, -1) + twin, body].join(':'), { key: keyA })),
    ).toMatchObject({ code: 'malformed' });
  });

  it('the wrong key fails with auth_failed', () => {
    expect(fail(() => decryptSecret(stored, { key: keyB }))).toMatchObject({ code: 'auth_failed' });
  });

  it('a ciphertext cut short or extended is rejected', () => {
    const [v, iv, tag, body] = stored.split(':');
    expect(
      fail(() => decryptSecret([v, iv, tag, body.slice(0, -2)].join(':'), { key: keyA })),
    ).toBeInstanceOf(SecretsError);
    expect(
      fail(() => decryptSecret([v, iv, tag, `${body}AA`].join(':'), { key: keyA })),
    ).toBeInstanceOf(SecretsError);
  });
});

describe('malformed input', () => {
  const bad = [
    '',
    'garbage',
    'v1:a:b',
    'v1:a:b:c:d',
    ':::',
    'v1:::',
    'v1:!!!:???:***',
    'v1:AAAA:AAAA:AAAA',
    null,
    undefined,
    42,
    {},
  ];
  it.each(bad.map((b) => [JSON.stringify(b), b]))(
    'decrypt(%s) throws a SecretsError, never anything else',
    (_n, value) => {
      expect(fail(() => decryptSecret(value, { key: keyA }))).toMatchObject({
        name: 'SecretsError',
        code: 'malformed',
      });
    },
  );
  it('an unknown key version is named as such, not decrypted', () => {
    const stored = encryptSecret('x', { key: keyA }).replace(/^v1/, 'v2');
    expect(fail(() => decryptSecret(stored, { key: keyA }))).toMatchObject({
      code: 'unsupported_version',
    });
  });
  it('refuses to encrypt nothing', () => {
    for (const v of ['', null, undefined, 5])
      expect(fail(() => encryptSecret(v, { key: keyA }))).toMatchObject({ code: 'malformed' });
  });
});

describe('the key', () => {
  it('parseKey accepts exactly 32 bytes of base64 and nothing else', () => {
    expect(parseKey(keyA)).toHaveLength(32);
    for (const bad of [
      undefined,
      '',
      'short',
      crypto.randomBytes(16).toString('base64'),
      crypto.randomBytes(33).toString('base64'),
      'not base64!!',
      42,
    ]) {
      expect(parseKey(bad), String(bad)).toBeNull();
    }
  });
  it('with no usable key, encrypt and decrypt say not_configured', () => {
    expect(fail(() => encryptSecret('x', { key: 'short' }))).toMatchObject({
      code: 'not_configured',
    });
    expect(
      fail(() =>
        decryptSecret('v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA:AAAA', { key: 'short' }),
      ),
    ).toMatchObject({ code: 'not_configured' });
  });
  describe('SECRETS_ENC_KEY is validated when the configuration loads', () => {
    const base = {
      MONGODB_URI: 'mongodb://x/y',
      JWT_ACCESS_SECRET: 'a'.repeat(20),
      JWT_REFRESH_SECRET: 'b'.repeat(20),
    };
    it('a good key loads, a wrong-length or non-base64 key is refused with a clear message', () => {
      expect(parseEnv({ ...base, SECRETS_ENC_KEY: keyA }).SECRETS_ENC_KEY).toBe(keyA);
      for (const bad of [crypto.randomBytes(16).toString('base64'), 'not-a-key!', 'short']) {
        expect(() => parseEnv({ ...base, SECRETS_ENC_KEY: bad })).toThrow(
          /SECRETS_ENC_KEY must be 32 random bytes/,
        );
      }
    });
    it('empty means not set; production requires it', () => {
      expect(parseEnv({ ...base, SECRETS_ENC_KEY: '' }).SECRETS_ENC_KEY).toBeUndefined();
      expect(() => parseEnv({ ...base, NODE_ENV: 'production' })).toThrow(
        /SECRETS_ENC_KEY is required in production/,
      );
      expect(() =>
        parseEnv({ ...base, NODE_ENV: 'production', SECRETS_ENC_KEY: keyA }),
      ).not.toThrow();
    });
  });
});
