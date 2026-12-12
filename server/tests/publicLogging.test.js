import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

// The real redaction list, with a logger that records every line at the most verbose level.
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

import request from 'supertest';
import { createApp } from '../src/app.js';
import { issueRenderToken } from '../src/services/renderToken.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createAgency, createBusiness } from './helpers/auth.js';

const app = createApp();
let biz;
beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  biz = await createBusiness(await createAgency());
  logLines.length = 0;
});

describe('public form logging', () => {
  it('no name, phone, email or message appears in any log line, for accepted or rejected submissions', async () => {
    const key = biz.form.publicKey;
    const token = issueRenderToken(key, new Date(Date.now() - 10_000));
    const good = {
      contact: { name: 'Zed Zebra', phone: '98765 43210', email: 'zed.zebra@example.com' },
      message: 'private enquiry words',
      consent: true,
      consentVersion: 1,
      renderToken: token,
    };
    await request(app)
      .post(`/api/v1/public/forms/${key}/submissions`)
      .set('Idempotency-Key', 'log-test-key-1')
      .send(good);
    await request(app)
      .post(`/api/v1/public/forms/${key}/submissions`)
      .set('Idempotency-Key', 'log-test-key-2')
      .send({ ...good, consent: false });
    await request(app)
      .post(`/api/v1/public/forms/${key}/submissions`)
      .set('Idempotency-Key', 'log-test-key-3')
      .send({ ...good, renderToken: 'forged' });
    expect(logLines.length).toBeGreaterThan(0); // the capture works: request lines exist
    const all = logLines.join('');
    for (const secret of [
      'Zed Zebra',
      '9876543210',
      '98765 43210',
      'zed.zebra@example.com',
      'private enquiry words',
    ]) {
      expect(all).not.toContain(secret);
    }
  });
});
