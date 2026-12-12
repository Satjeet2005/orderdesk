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
  // Personal data of leads and visitors never reaches the logs (PRD 9.7).
  'contact',
  '*.contact',
  'lead',
  '*.lead',
  'phone',
  '*.phone',
  'email',
  '*.email',
  'req.body',
  'body',
];

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : 'info',
  redact: REDACT_PATHS,
});
