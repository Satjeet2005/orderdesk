import pino from 'pino';
import { env } from '../config/env.js';

// Never log credentials or tokens, even by accident. Exported so a test can prove the list works.
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'currentPassword',
  'newPassword',
  'temporaryPassword',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.temporaryPassword',
];

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : 'info',
  redact: REDACT_PATHS,
});
