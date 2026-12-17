import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

// A server with a key and the free tier, so triage is queued for demo agencies (no model is ever called here).
vi.mock('../src/config/env.js', async (importOriginal) => {
  const m = await importOriginal();
  return {
    ...m,
    env: Object.freeze({
      ...m.env,
      GEMINI_API_KEY: 'test-key-not-real',
      GEMINI_TIER: 'free',
      PUBLIC_API_URL: 'https://api.example.test',
    }),
  };
});
// The real verifier, wrapped so a test can see the simulator really goes through it.
vi.mock('../src/services/metaWebhook.js', async (importOriginal) => {
  const m = await importOriginal();
  return { ...m, verifyAndIngestMetaWebhook: vi.fn(m.verifyAndIngestMetaWebhook) };
});

import request from 'supertest';
import { createApp } from '../src/app.js';
import { Business } from '../src/models/Business.js';
import { Job } from '../src/models/Job.js';
import { Lead } from '../src/models/Lead.js';
import { Agency } from '../src/models/Agency.js';
import { decryptSecret, encryptSecret } from '../src/services/secrets.js';
import {
  signBody,
  SIGNATURE_HEADER,
  verifyAndIngestMetaWebhook,
} from '../src/services/metaWebhook.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createAgency, createBusiness, createUserWithRole } from './helpers/auth.js';

const app = createApp();
const call = (method, path, who, body) => {
  const r = request(app)[method](`/api/v1${path}`).set('Authorization', who.authHeader);
  return body === undefined ? r : r.send(body);
};
let agency;
let business;
let owner;
let staff;

beforeAll(async () => {
  await startDb();
  await Promise.all([Lead.init(), Job.init()]);
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  verifyAndIngestMetaWebhook.mockClear();
  agency = await createAgency({ isDemo: true });
  business = await createBusiness(agency, { vertical: 'real_estate' });
  owner = await createUserWithRole('business_owner', { agency, business });
  staff = await createUserWithRole('business_staff', { agency, business });
});
const rotate = (who = owner) =>
  call('post', `/businesses/${business._id}/integrations/meta/rotate-secret`, who, {
    confirmRotate: true,
  });
const storedSecret = async () =>
  (await Business.findById(business._id).select('+meta.secretEnc').lean()).meta.secretEnc;

describe('GET /businesses/:id/integrations/meta', () => {
  it('before a secret exists: labelled simulated, not configured, the verify token and the webhook address, no secret', async () => {
    const res = await call('get', `/businesses/${business._id}/integrations/meta`, owner);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.meta).toMatchObject({
      provider: 'meta_ads_sim',
      label: 'Meta Lead Ads (simulated)',
      simulated: true,
      configured: false,
      secretHint: null,
      verifyToken: (await Business.findById(business._id).lean()).meta.verifyToken,
      webhookPath: `/api/v1/webhooks/meta-sim/${business._id}`,
      webhookUrl: `https://api.example.test/api/v1/webhooks/meta-sim/${business._id}`,
    });
  });

  it('staff cannot see integration settings (403)', async () => {
    expect((await call('get', `/businesses/${business._id}/integrations/meta`, staff)).status).toBe(
      403,
    );
  });
});

describe('POST .../rotate-secret', () => {
  it('needs an explicit confirmation, like the form key', async () => {
    for (const body of [
      {},
      { confirmRotate: false },
      { confirmRotate: 'yes' },
      { confirmRotate: true, extra: 1 },
    ]) {
      const res = await call(
        'post',
        `/businesses/${business._id}/integrations/meta/rotate-secret`,
        owner,
        body,
      );
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await storedSecret()).toBeUndefined();
  });

  it('creates the secret and shows it ONCE; stored encrypted; later reads carry only a masked hint', async () => {
    const res = await rotate();
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const { secret } = res.body.meta;
    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(res.body.meta).toMatchObject({
      configured: true,
      secretHint: `••••••••${secret.slice(-4)}`,
    });

    const stored = await storedSecret();
    expect(stored.startsWith('v1:')).toBe(true);
    expect(stored).not.toContain(secret);
    expect(decryptSecret(stored)).toBe(secret);

    const reads = [
      await call('get', `/businesses/${business._id}/integrations/meta`, owner),
      await call('get', `/businesses/${business._id}`, owner),
      await call('get', '/businesses', owner),
      await call('get', `/businesses/${business._id}/form`, owner),
    ];
    for (const r of reads) {
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).not.toContain(secret);
      expect(JSON.stringify(r.body)).not.toContain('secretEnc');
      expect(JSON.stringify(r.body)).not.toContain(stored);
    }
    expect(reads[0].body.meta.secret).toBeUndefined();
    expect(reads[0].body.meta.secretHint).toBe(`••••••••${secret.slice(-4)}`);
  });

  it('rotating replaces it: the old secret stops verifying at once, the new one works', async () => {
    const first = (await rotate()).body.meta.secret;
    const second = (await rotate()).body.meta.secret;
    expect(second).not.toBe(first);
    const raw = Buffer.from(JSON.stringify({ object: 'page', entry: [{ changes: [] }] }));
    const hook = (s) =>
      request(app)
        .post(`/api/v1/webhooks/meta-sim/${business._id}`)
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signBody(raw, s))
        .send(raw.toString());
    expect((await hook(first)).status).toBe(401);
    expect((await hook(second)).status).toBe(200);
  });

  it('if someone else rotates between reading and writing, this rotation loses with 409 and their secret stays', async () => {
    const real = Business.findOneAndUpdate.bind(Business);
    let theirs;
    const spy = vi.spyOn(Business, 'findOneAndUpdate').mockImplementation((...args) => ({
      lean: async () => {
        if (!theirs) {
          theirs = encryptSecret('whsec_competitor');
          await Business.collection.updateOne(
            { _id: business._id },
            { $set: { 'meta.secretEnc': theirs, 'meta.secretRotatedAt': new Date() } },
          );
        }
        return real(...args).lean();
      },
    }));
    let res;
    try {
      res = await rotate();
    } finally {
      spy.mockRestore();
    }
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).not.toContain('whsec_');
    expect(await storedSecret()).toBe(theirs);
  });

  it('a first rotation and a later one (not racing) both succeed and give different secrets', async () => {
    const a = (await rotate()).body.meta.secret;
    const b = (await rotate()).body.meta.secret;
    expect(a).not.toBe(b);
  });

  it('staff 403; an archived business 409', async () => {
    expect((await rotate(staff)).status).toBe(403);
    await Business.updateOne({ _id: business._id }, { isArchived: true });
    // an archived business also blocks its own users at the gate (401), so use an admin
    const admin = await createUserWithRole('agency_admin', { agency });
    expect((await rotate(admin)).status).toBe(409);
  });
});

describe('POST /businesses/:id/simulate/meta-lead ("Send a test lead")', () => {
  const simulate = (body = {}, who = owner) =>
    call('post', `/businesses/${business._id}/simulate/meta-lead`, who, body);

  it('before a secret exists: 409, and nothing is created', async () => {
    const res = await simulate();
    expect(res.status).toBe(409);
    expect(await Lead.countDocuments()).toBe(0);
  });

  it('goes through verifyAndIngestMetaWebhook with the raw bytes and a valid signature made with the decrypted secret', async () => {
    const { secret } = (await rotate()).body.meta;
    const res = await simulate();
    expect(res.status).toBe(201);
    expect(res.body.result).toMatchObject({
      simulated: true,
      label: 'Meta Lead Ads (simulated)',
      received: 1,
      created: 1,
      duplicates: 0,
      rejected: 0,
    });
    expect(verifyAndIngestMetaWebhook).toHaveBeenCalledTimes(1);
    const [raw, headers, id] = verifyAndIngestMetaWebhook.mock.calls[0];
    expect(Buffer.isBuffer(raw)).toBe(true);
    expect(id).toBe(String(business._id));
    expect(headers[SIGNATURE_HEADER]).toBe(signBody(raw, secret));
  });

  it('makes a labelled meta_ads_sim demo lead and queues triage like any other lead', async () => {
    await rotate();
    await simulate();
    const lead = await Lead.findOne().lean();
    expect(lead).toMatchObject({
      source: 'meta_ads_sim',
      businessId: business._id,
      agencyId: agency._id,
    });
    expect(lead.contact.isDemo).toBe(true);
    expect(lead.attribution.utmCampaign).toMatch(/simulated/);
    const jobs = await Job.find().lean();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload).toMatchObject({ leadId: String(lead._id), origin: 'public' });
  });

  it('the same leadgenId again is a replay: no second lead, and the response says so', async () => {
    await rotate();
    await simulate({ leadgenId: 'sim_fixed_1' });
    const again = await simulate({ leadgenId: 'sim_fixed_1' });
    expect(again.body.result).toMatchObject({ created: 0, duplicates: 1 });
    expect(await Lead.countDocuments()).toBe(1);
  });

  it('an ordinary agency on the free tier still gets the lead, marked AI not enabled', async () => {
    await Agency.updateOne({ _id: agency._id }, { isDemo: false });
    await rotate();
    await simulate();
    expect((await Lead.findOne().lean()).ai).toMatchObject({
      status: 'skipped',
      error: 'ai_not_enabled',
    });
    expect(await Job.countDocuments()).toBe(0);
  });

  it('staff 403; unknown fields and a bad template 400', async () => {
    await rotate();
    expect((await simulate({}, staff)).status).toBe(403);
    expect((await simulate({ template: 9 })).status).toBe(400);
    expect((await simulate({ extra: 1 })).status).toBe(400);
    expect((await simulate({ leadgenId: 'bad id!' })).status).toBe(400);
  });

  it('a secret that cannot be decrypted (key changed) is a clear server error, not a shortcut around verification', async () => {
    await rotate();
    await Business.updateOne(
      { _id: business._id },
      { 'meta.secretEnc': 'v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA:AAAA' },
    );
    const res = await simulate();
    expect(res.status).toBe(500);
    expect(await Lead.countDocuments()).toBe(0);
  });
});
