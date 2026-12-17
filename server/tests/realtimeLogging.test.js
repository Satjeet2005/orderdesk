import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';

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

import { Lead } from '../src/models/Lead.js';
import { createLead } from '../src/services/leadIntake.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { buildWorld } from './helpers/world.js';
import {
  closeClients,
  connect,
  nextDisconnect,
  settle,
  signToken,
  startRealtimeServer,
} from './helpers/realtime.js';

let w;
let rt;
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
afterEach(async () => {
  closeClients();
  await rt?.stop();
});

const NAME = 'Quillon Zarbatov';
const PHONE = '+919811122233';
const EMAIL = 'quillon.zarbatov@example.com';
const TEXT = 'LEADMESSAGEWORD 2BHK chahiye';

describe('the socket paths never log tokens, payloads, ids or personal data', () => {
  it('connect, every kind of refusal, event emit, client misuse, token expiry and disconnect', async () => {
    rt = await startRealtimeServer();
    const shortToken = signToken(
      { sub: String(w.ownerA1.user._id), payload: {} },
      { expiresIn: 2 },
    );
    const forged = signToken(
      { sub: String(w.ownerA1.user._id), payload: {} },
      { secret: 'a-completely-different-secret-value' },
    );
    const tokens = [
      w.ownerA1.token,
      w.adminA.token,
      w.staffA1.token,
      shortToken,
      forged,
      'GARBAGETOKENWORD',
    ];

    // accepted, refused (garbage, forged, bad origin), a refusal for a deactivated account
    const owner = (await connect(rt.url, { token: w.ownerA1.token })).socket;
    await connect(rt.url, { token: 'GARBAGETOKENWORD' });
    await connect(rt.url, { token: forged });
    await connect(rt.url, {
      token: w.adminA.token,
      headers: { Origin: 'http://EVILORIGINWORD.example' },
    });
    await connect(rt.url, {});
    const admin = (await connect(rt.url, { token: w.adminA.token })).socket;
    const expiring = (await connect(rt.url, { token: shortToken })).socket;

    // an event: its payload (ids, source, timestamps) must not be logged
    const { lead } = await createLead({
      scope: { agencyId: w.agencyA._id, businessId: w.a1._id },
      source: 'web_form',
      contact: { name: NAME, phone: PHONE, email: EMAIL },
      message: TEXT,
      consent: { given: true, textVersion: 1 },
    });
    await settle(300);
    expect(owner.events.map((e) => e.event)).toContain('lead:created');

    // a client that misbehaves is disconnected
    owner.emit('join', `business:${w.b1._id}`);
    expect(await nextDisconnect(owner)).toBe(true);
    // a token that runs out
    expect(await nextDisconnect(expiring, 4500)).toBe(true);
    admin.close();
    await settle(200);

    // a throttled connection
    await rt.stop();
    rt = await startRealtimeServer({ connectPerMinute: 1 });
    await connect(rt.url, { token: w.ownerA1.token });
    await connect(rt.url, { token: w.ownerA1.token });
    await settle(200);

    const all = logLines.join('');
    // it really did log the lifecycle, or the absence below would prove nothing
    for (const msg of [
      'Socket connected',
      'Socket disconnected',
      'Socket token expired',
      'Event emitted',
      'Socket refused',
    ]) {
      expect(all, msg).toContain(msg);
    }
    for (const reason of ['"reason":"auth"', '"reason":"origin"', '"reason":"throttle"']) {
      expect(all, reason).toContain(reason);
    }

    const forbidden = [
      ...tokens,
      ...tokens.map((t) => t.split('.')[1]).filter(Boolean), // a token's payload part
      NAME,
      'Quillon',
      PHONE,
      '9811122233',
      EMAIL,
      'LEADMESSAGEWORD',
      String(lead._id),
      String(w.a1._id),
      String(w.agencyA._id),
      String(w.ownerA1.user._id),
      String(w.adminA.user._id),
      'EVILORIGINWORD', // attacker-controlled header values are not echoed either
      '127.0.0.1', // nor addresses
      'createdAt',
      'leadId',
      'businessId',
      'owner.a1@example.com',
    ];
    for (const needle of forbidden) {
      expect(all, `log must not contain ${needle.slice(0, 24)}`).not.toContain(needle);
    }
  }, 20_000);
});
