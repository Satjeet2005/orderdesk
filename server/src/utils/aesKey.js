// A 32-byte AES-256 key given as base64. Pure, so config/env.js can validate it without importing
// anything that imports the config.
export function parseKey(base64) {
  if (typeof base64 !== 'string' || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(base64)) return null;
  const key = Buffer.from(base64, 'base64');
  return key.length === 32 ? key : null;
}
