import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { parseKey } from '../utils/aesKey.js';

// Encrypts the per-business webhook secrets (PRD 13.2). HMAC verification needs the raw secret, so
// it cannot be hashed; it is stored AES-256-GCM encrypted instead.
//
// Stored form: "v1:<iv>:<tag>:<ciphertext>", the three parts base64url. "v1" is the KEY VERSION: it
// says which key and format made the value, so a later key can be introduced without guessing.
// A fresh random 12-byte IV is used for every encryption (never reused with the same key); the
// 16-byte authentication tag is checked on decryption, so a changed byte or the wrong key fails
// loudly instead of returning garbage.

export { parseKey };
export const KEY_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class SecretsError extends Error {
  constructor(code) {
    super(code);
    this.name = 'SecretsError';
    this.code = code; // not_configured | malformed | unsupported_version | auth_failed
  }
}

function keyOf(explicit) {
  const key = parseKey(explicit ?? env.SECRETS_ENC_KEY);
  if (!key) throw new SecretsError('not_configured');
  return key;
}

export const secretsConfigured = (explicit) => parseKey(explicit ?? env.SECRETS_ENC_KEY) !== null;

export function encryptSecret(plaintext, { key } = {}) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) throw new SecretsError('malformed');
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyOf(key), iv, { authTagLength: TAG_BYTES });
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const part = (b) => b.toString('base64url');
  return `${KEY_VERSION}:${part(iv)}:${part(cipher.getAuthTag())}:${part(body)}`;
}

export function decryptSecret(stored, { key } = {}) {
  if (typeof stored !== 'string') throw new SecretsError('malformed');
  const parts = stored.split(':');
  if (parts.length !== 4) throw new SecretsError('malformed');
  const [version, ivText, tagText, bodyText] = parts;
  if (version !== KEY_VERSION) {
    throw new SecretsError(/^v\d+$/.test(version) ? 'unsupported_version' : 'malformed');
  }
  const b64url = /^[A-Za-z0-9_-]*$/;
  if (![ivText, tagText, bodyText].every((p) => b64url.test(p)))
    throw new SecretsError('malformed');
  const iv = Buffer.from(ivText, 'base64url');
  const tag = Buffer.from(tagText, 'base64url');
  const body = Buffer.from(bodyText, 'base64url');
  // Only the canonical encoding is accepted: base64url can carry unused bits in its last character,
  // so two different strings could otherwise decode to the same bytes.
  const canonical =
    iv.toString('base64url') === ivText &&
    tag.toString('base64url') === tagText &&
    body.toString('base64url') === bodyText;
  if (!canonical || iv.length !== IV_BYTES || tag.length !== TAG_BYTES || body.length === 0) {
    throw new SecretsError('malformed');
  }
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyOf(key), iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch (err) {
    if (err instanceof SecretsError) throw err;
    throw new SecretsError('auth_failed'); // wrong key, or any byte changed
  }
}
