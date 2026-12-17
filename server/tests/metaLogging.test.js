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
import { Business } from '../src/models/Business.js';
import { Lead } from '../src/models/Lead.js';
import { encryptSecret } from '../src/services/secrets.js';
import { signBody } from '../src/services/metaWebhook.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createAgency, createBusiness, createUserWithRole } from './helpers/auth.js';

const app = createApp();
const SECRET = 'whsec_LOGSECRETVALUE_0123456789';
beforeAll(async () => {
  await startDb();
  await Lead.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  logLines.length = 0;
});

describe('the Meta webhook and its settings never log what they carry', () => {
  it('no secret, signature, name, phone, e-mail, campaign or message appears in any line, for success or any failure', async () => {
    const agency = await createAgency();
    const business = await createBusiness(agency);
    await Business.updateOne(
      { _id: business._id },
      { 'meta.secretEnc': encryptSecret(SECRET), 'meta.secretRotatedAt': new Date() },
    );
    const owner = await createUserWithRole('business_owner', { agency, business });

    const body = JSON.stringify({
      object: 'page',
      entry: [
        {
          changes: [
            {
              field: 'leadgen',
              value: {
                leadgen_id: 'lg_log',
                campaign_name: 'CAMPAIGNWORD sale',
                ad_name: 'ADWORD',
                field_data: [
                  { name: 'full_name', values: ['Zed Zebrowski'] },
                  { name: 'phone_number', values: ['+919876501234'] },
                  { name: 'email', values: ['zed.zebrowski@example.com'] },
                  { name: 'note', values: ['MESSAGEWORD purple-elephant'] },
                ],
              },
            },
          ],
        },
      ],
    });
    const url = `/api/v1/webhooks/meta-sim/${business._id}`;
    const signature = signBody(Buffer.from(body), SECRET);
    const send = (raw, sig) =>
      request(app)
        .post(url)
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', sig)
        .send(raw);

    expect((await send(body, signature)).status).toBe(200); // success
    expect((await send(body, 'sha256=' + 'a'.repeat(64))).status).toBe(401); // bad signature
    expect((await send(`${body} `, signature)).status).toBe(401); // tampered
    expect(
      (await send('garbage MESSAGEWORD', signBody(Buffer.from('garbage MESSAGEWORD'), SECRET)))
        .status,
    ).toBe(401); // malformed
    expect(
      (
        await request(app).get(url).query({
          'hub.mode': 'subscribe',
          'hub.verify_token': 'LOGTOKENGUESS',
          'hub.challenge': 'c1',
        })
      ).status,
    ).toBe(403);
    // the settings: create/replace a secret, simulate
    const rotated = await request(app)
      .post(`/api/v1/businesses/${business._id}/integrations/meta/rotate-secret`)
      .set('Authorization', owner.authHeader)
      .send({ confirmRotate: true });
    const newSecret = rotated.body.meta.secret;
    await request(app)
      .post(`/api/v1/businesses/${business._id}/simulate/meta-lead`)
      .set('Authorization', owner.authHeader)
      .send({});
    await request(app)
      .get(`/api/v1/businesses/${business._id}/integrations/meta`)
      .set('Authorization', owner.authHeader);

    expect(logLines.length).toBeGreaterThan(0); // the capture works: request and rejection lines exist
    const all = logLines.join('');
    expect(all).toContain('Meta webhook rejected'); // the rejections are logged, as codes only
    for (const secret of [
      SECRET,
      'LOGSECRETVALUE',
      newSecret,
      newSecret.slice(6),
      signature,
      signature.slice(7),
      'aaaaaaaaaaaaaaaaaaaaaaaa',
      'Zed Zebrowski',
      'Zebrowski',
      '9876501234',
      'zed.zebrowski',
      'CAMPAIGNWORD',
      'ADWORD',
      'MESSAGEWORD',
      'purple-elephant',
      'LOGTOKENGUESS',
      'secretEnc',
      'v1:',
    ]) {
      expect(all, `log leaked ${secret}`).not.toContain(secret);
    }
    // only short reason codes: the log says WHY internally, never anything from the request
    expect(all).toMatch(/"reason":"(bad_signature|malformed_body|integration_unavailable)"/);
  });
});
