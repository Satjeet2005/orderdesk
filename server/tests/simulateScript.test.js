import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { Business } from '../src/models/Business.js';
import { Lead } from '../src/models/Lead.js';
import { encryptSecret } from '../src/services/secrets.js';
import { sendSimulatedLead } from '../scripts/simulateMetaLead.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createAgency, createBusiness } from './helpers/auth.js';

const SECRET = 'whsec_script_test_secret';
let server;
let baseUrl;
let business;

beforeAll(async () => {
  await startDb();
  await Lead.init();
  server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await stopDb();
});
beforeEach(async () => {
  await clearDb();
  business = await createBusiness(await createAgency());
  await Business.updateOne(
    { _id: business._id },
    { 'meta.secretEnc': encryptSecret(SECRET), 'meta.secretRotatedAt': new Date() },
  );
});

describe('scripts/simulateMetaLead.js over real HTTP', () => {
  it('a signed delivery creates a lead; the same leadgen id again creates none; a wrong secret is rejected', async () => {
    const args = {
      baseUrl,
      businessId: String(business._id),
      secret: SECRET,
      leadgenId: 'script_lg_1',
    };
    expect((await sendSimulatedLead(args)).status).toBe(200);
    expect((await sendSimulatedLead(args)).status).toBe(200);
    expect(await Lead.countDocuments()).toBe(1);
    const bad = await sendSimulatedLead({
      ...args,
      leadgenId: 'script_lg_2',
      secret: 'whsec_wrong',
    });
    expect(bad.status).toBe(401);
    expect(await Lead.countDocuments()).toBe(1);
  });
});
