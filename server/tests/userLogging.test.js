import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

// Replace the app logger with one that records every line at the most verbose level, using the
// real redaction list, so we can prove what would reach the logs.
const logLines = vi.hoisted(() => []);
vi.mock('../src/utils/logger.js', async () => {
  const { default: pino } = await import('pino');
  const { Writable } = await import('node:stream');
  const REDACT_PATHS = (await vi.importActual('../src/utils/logger.js')).REDACT_PATHS;
  const sink = new Writable({
    write(chunk, _enc, done) {
      logLines.push(chunk.toString());
      done();
    },
  });
  return { REDACT_PATHS, logger: pino({ level: 'trace', redact: REDACT_PATHS }, sink) };
});

import { createApp } from '../src/app.js';
import { REDACT_PATHS, logger } from '../src/utils/logger.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { api as makeApi, buildWorld } from './helpers/world.js';

const app = createApp();
const api = makeApi(app);
let w;

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  w = await buildWorld();
  logLines.length = 0;
});

describe('temporary passwords and logging', () => {
  it('the temporary password never appears in any log line, even with trace logging on', async () => {
    const res = await api('post', '/users', w.ownerA1, {
      name: 'Logged Staffer',
      email: 'logged@example.com',
      role: 'business_staff',
    });
    expect(res.status).toBe(201);
    expect(logLines.length).toBeGreaterThan(0); // the logger really is capturing (request logs)
    expect(logLines.join('')).not.toContain(res.body.temporaryPassword);
    expect(logLines.join('')).not.toContain('logged@example.com');
  });

  it('a stray log call that includes password fields is redacted', () => {
    logger.info({ temporaryPassword: 'TEMP-SECRET-1', password: 'PW-SECRET-2' }, 'oops');
    logger.info({ body: { newPassword: 'NEW-SECRET-3', currentPassword: 'CUR-SECRET-4' } }, 'oops');
    const out = logLines.join('');
    for (const secret of ['TEMP-SECRET-1', 'PW-SECRET-2', 'NEW-SECRET-3', 'CUR-SECRET-4']) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[Redacted]');
    expect(REDACT_PATHS).toEqual(
      expect.arrayContaining(['temporaryPassword', '*.temporaryPassword']),
    );
  });
});
