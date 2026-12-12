import crypto from 'node:crypto';

// URL-safe random string with `bytes` bytes of entropy (24 bytes -> 32 characters).
export const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');
