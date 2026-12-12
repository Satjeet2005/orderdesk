import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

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
import { Lead } from '../src/models/Lead.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { api as makeApi, buildWorld } from './helpers/world.js';

const app = createApp();
const api = makeApi(app);
let w;

// Distinctive values, so a leak anywhere (response body or log line) is found by simple search.
const SECRETS = {
  name: 'Zedekiah Zebrowski',
  phone: '98765 43299',
  phoneDigits: '9876543299',
  email: 'zed.private@example.com',
  message: 'private enquiry words about my budget',
  note: 'confidential call note text',
};
const bigName = `${SECRETS.name} `.repeat(20); // over the 80 character limit

beforeAll(async () => {
  await startDb();
  await Lead.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  w = await buildWorld();
  logLines.length = 0;
});

const leaks = (text) =>
  Object.values(SECRETS).filter((v) => text.toLowerCase().includes(v.toLowerCase()));

describe('lead routes never echo or log submitted personal data', () => {
  it('bad payloads: responses and logs contain none of the submitted values', async () => {
    const lead = await Lead.create({
      agencyId: w.agencyA._id,
      businessId: w.a1._id,
      source: 'manual',
      contact: { name: 'Existing Person', phone: '+919811100000' },
    });
    const base = `/businesses/${w.a1._id}/leads`;
    const responses = [];
    const send = async (...args) => responses.push(await api(...args));

    // create: invalid email, over-long name, unknown keys, wrong types, injection keys
    await send('post', base, w.ownerA1, {
      contact: { name: SECRETS.name, phone: SECRETS.phone, email: 'not-an-email-zed.private' },
    });
    await send('post', base, w.ownerA1, { contact: { name: bigName, phone: SECRETS.phone } });
    await send('post', base, w.ownerA1, {
      contact: { name: SECRETS.name, phone: SECRETS.phone },
      source: SECRETS.message,
    });
    await send('post', base, w.ownerA1, {
      contact: { name: SECRETS.name, phone: 12345 },
      message: SECRETS.message,
    });
    await send('post', base, w.ownerA1, {
      contact: { name: SECRETS.name, phone: '123', extra: SECRETS.email },
    });
    await send('post', base, w.ownerA1, {
      contact: { name: SECRETS.name, phone: '123' },
      message: SECRETS.message,
    }); // valid shape, unreachable contact
    await send('post', base, w.ownerA1, {
      contact: { name: SECRETS.name, phone: SECRETS.phone },
      message: 'x'.repeat(2001) + SECRETS.message,
    });
    await send('post', base, w.ownerA1, { contact: { $ne: SECRETS.name } });
    // patch
    await send('patch', `/leads/${lead._id}`, w.ownerA1, {
      tags: [SECRETS.name, SECRETS.name.toUpperCase()],
    });
    await send('patch', `/leads/${lead._id}`, w.ownerA1, { tags: ['x'.repeat(41) + SECRETS.name] });
    await send('patch', `/leads/${lead._id}`, w.ownerA1, { nextFollowUpAt: SECRETS.message });
    await send('patch', `/leads/${lead._id}`, w.ownerA1, {
      contact: { name: SECRETS.name, phone: SECRETS.phone },
    });
    await send('patch', `/leads/${lead._id}`, w.ownerA1, { assignedTo: SECRETS.email });
    // notes
    await send('post', `/leads/${lead._id}/notes`, w.ownerA1, { type: SECRETS.note, text: 'hi' });
    await send('post', `/leads/${lead._id}/notes`, w.ownerA1, {
      type: 'note',
      text: SECRETS.note.repeat(60),
    });
    await send('post', `/leads/${lead._id}/notes`, w.ownerA1, {
      type: 'note',
      text: SECRETS.note,
      by: SECRETS.email,
    });
    // list: personal data in query values that are invalid, and a valid search for a person
    await send('get', `${base}?status=${encodeURIComponent(SECRETS.name)}`, w.ownerA1);
    await send('get', `${base}?q=${encodeURIComponent(SECRETS.name)}`, w.ownerA1);
    await send('get', `${base}?q=${SECRETS.phoneDigits}`, w.ownerA1);
    await send('get', `${base}?${SECRETS.email}=1`, w.ownerA1);
    // malformed ids
    await send('get', `/leads/${encodeURIComponent(SECRETS.email)}`, w.ownerA1);

    expect(responses.length).toBe(21);
    expect(responses.filter((r) => r.status === 400).length).toBeGreaterThanOrEqual(15);
    for (const [i, res] of responses.entries()) {
      expect(leaks(JSON.stringify(res.body)), `response #${i} (${res.status})`).toEqual([]);
    }
    expect(logLines.length).toBeGreaterThan(0); // the capture really sees request lines
    expect(leaks(logLines.join('')), 'log lines').toEqual([]);
  });

  it('successful operations do not log personal data either (create, search, note, erase)', async () => {
    const base = `/businesses/${w.a1._id}/leads`;
    const created = await api('post', base, w.ownerA1, {
      contact: { name: SECRETS.name, phone: SECRETS.phone, email: SECRETS.email },
      message: SECRETS.message,
    });
    expect(created.status).toBe(201);
    const id = created.body.lead.id;
    await api('get', `${base}?q=${encodeURIComponent(SECRETS.email)}`, w.ownerA1);
    await api('post', `/leads/${id}/notes`, w.ownerA1, { type: 'call', text: SECRETS.note });
    await api('get', `/leads/${id}`, w.ownerA1);
    await api('delete', `/leads/${id}`, w.ownerA1);
    expect(logLines.length).toBeGreaterThan(0);
    expect(leaks(logLines.join(''))).toEqual([]);
  });

  it('an unexpected server error logs type and frames but not the message (which can quote a value)', async () => {
    const { createErrorHandler } = await import('../src/middleware/errorHandler.js');
    const handler = createErrorHandler({ isProduction: false });
    const err = new Error(`E11000 duplicate key { email: "${SECRETS.email}" }`);
    err.code = 11000;
    const res = { status: () => res, json: () => res };
    handler(err, {}, res, () => {});
    const text = logLines.join('');
    expect(text).toContain('Unhandled error');
    expect(text).toContain('11000');
    expect(leaks(text)).toEqual([]);
  });
});
