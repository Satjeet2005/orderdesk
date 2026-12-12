import crypto from 'node:crypto';

// No look-alike characters (0/O, 1/l/I), so a password read aloud or from a screen is not misread.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const ALPHABET = LETTERS + DIGITS;

// Uniform pick from `chars` using random bytes. Bytes at or above the largest multiple of the
// alphabet size are thrown away (rejection sampling), so there is no modulo bias.
function pick(chars) {
  const limit = 256 - (256 % chars.length);
  for (;;) {
    const [byte] = crypto.randomBytes(1);
    if (byte < limit) return chars[byte % chars.length];
  }
}

/**
 * A random temporary password of `length` (default 16, minimum 12) that satisfies the password
 * rules (8+ characters, a letter, a number, well under bcrypt's 72 bytes). It is shown to the
 * creator once and never stored or logged; only its bcrypt hash is kept.
 */
export function generateTempPassword(length = 16) {
  if (length < 12) throw new Error('Temporary passwords must be at least 12 characters');
  for (;;) {
    const candidate = Array.from({ length }, () => pick(ALPHABET)).join('');
    if (/[A-Za-z]/.test(candidate) && /\d/.test(candidate)) return candidate;
  }
}
