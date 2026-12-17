import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { Business } from '../src/models/Business.js';
import { Job } from '../src/models/Job.js';
import { Lead } from '../src/models/Lead.js';
import { encryptSecret } from '../src/services/secrets.js';
import {
  signBody,
  verifyAndIngestMetaWebhook,
  verifyHandshake,
} from '../src/services/metaWebhook.js';
import { buildSimulatedPayload } from '../src/services/metaSim.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createAgency, createBusiness } from './helpers/auth.js';

const app = createApp();
const SECRET = 'whsec_test_secret_for_business_one';
const OTHER_SECRET = 'whsec_test_secret_for_business_two';
let biz;
let other;

beforeAll(async () => {
  await startDb();
  await Promise.all([Lead.init(), Job.init()]);
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  const agency = await createAgency();
  biz = await withSecret(await createBusiness(agency), SECRET);
  other = await withSecret(await createBusiness(agency), OTHER_SECRET);
});

async function withSecret(business, secret) {
  await Business.updateOne(
    { _id: business._id },
    { $set: { 'meta.secretEnc': encryptSecret(secret), 'meta.secretRotatedAt': new Date() } },
  );
  return Business.findById(business._id).lean();
}

const path = (b = biz) => `/api/v1/webhooks/meta-sim/${b._id}`;
const leadgen = (id, fields, extra = {}) => ({
  field: 'leadgen',
  value: { leadgen_id: id, field_data: fields, ...extra },
});
const payload = (...changes) => ({ object: 'page', entry: [{ changes }] });
const f = (name, ...values) => ({ name, values });
const goodChange = (id = 'lg_1', extra = {}) =>
  leadgen(
    id,
    [
      f('full_name', 'Riya Demo'),
      f('phone_number', '+91 98765 43210'),
      f('email', 'riya@example.com'),
      f('what_are_you_looking_for', '2BHK near Sector 70'),
    ],
    { campaign_name: 'Spring Homes', ad_name: 'Carousel A', ...extra },
  );

/** Sends exactly `raw` (a string), signed over exactly those bytes unless told otherwise. */
const post = (raw, { secret = SECRET, signature, business = biz, headers = {} } = {}) => {
  const r = request(app).post(path(business)).set('Content-Type', 'application/json');
  const sig = signature === undefined ? signBody(Buffer.from(raw), secret) : signature;
  if (sig !== null) r.set('X-Hub-Signature-256', sig);
  for (const [k, v] of Object.entries(headers)) r.set(k, v);
  return r.send(raw);
};
const send = (obj, opts) => post(JSON.stringify(obj), opts);

describe('handshake (GET)', () => {
  const get = (query, business = biz) => request(app).get(path(business)).query(query);
  const good = () => ({
    'hub.mode': 'subscribe',
    'hub.verify_token': biz.meta.verifyToken,
    'hub.challenge': 'abc123',
  });

  it('echoes the challenge as plain text when the token matches', async () => {
    const res = await get(good());
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    expect(res.text).toBe('abc123');
  });

  it('every failure is the same 403 with the same body: wrong token, unknown business, archived, no secret, bad or extra parameters', async () => {
    const noSecret = await createBusiness(await createAgency());
    const archived = await withSecret(
      await createBusiness(await createAgency(), { isArchived: true }),
      'x',
    );
    const wrongToken = await get({ ...good(), 'hub.verify_token': 'nope' });
    expect(wrongToken.status).toBe(403);
    const attempts = [
      get(good(), { _id: '64b000000000000000000001' }),
      get({ ...good(), 'hub.verify_token': biz.meta.verifyToken.slice(0, -1) }),
      get(good(), noSecret).then((r) => r),
      get(
        {
          'hub.mode': 'subscribe',
          'hub.verify_token': archived.meta.verifyToken,
          'hub.challenge': 'abc',
        },
        archived,
      ),
      get({ ...good(), 'hub.mode': 'unsubscribe' }),
      get({ 'hub.mode': 'subscribe', 'hub.verify_token': biz.meta.verifyToken }),
      get({ ...good(), extra: '1' }),
      get({ ...good(), 'hub.challenge': '<script>alert(1)</script>' }),
      get({ ...good(), 'hub.challenge': 'a'.repeat(129) }),
      get(good(), { _id: 'not-an-object-id' }),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual(wrongToken.body);
    }
  });

  it('does not accept the verify token as the signing secret, nor the reverse', async () => {
    const raw = JSON.stringify(payload(goodChange('lg_x')));
    const res = await post(raw, { secret: biz.meta.verifyToken });
    expect(res.status).toBe(401);
    expect(await Lead.countDocuments()).toBe(0);
  });
});

describe('the signature scheme itself (independent of our own signer)', () => {
  it('is HMAC-SHA256 over the raw bytes, hex, prefixed "sha256=": what Meta sends', async () => {
    const raw = JSON.stringify(payload(goodChange('lg_kat')));
    const meta = `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
    expect(signBody(Buffer.from(raw), SECRET)).toBe(meta);
    expect((await post(raw, { signature: meta })).status).toBe(200);
    // an HMAC with another hash, or over a different key, is not accepted
    for (const algo of ['sha1', 'sha512']) {
      const wrong = `sha256=${crypto.createHmac(algo, SECRET).update(raw).digest('hex').slice(0, 64)}`;
      expect((await post(raw.replace('lg_kat', 'lg_kat2'), { signature: wrong })).status).toBe(401);
    }
    expect(await Lead.countDocuments()).toBe(1);
  });
  it('an upper-case hex signature is accepted (hex is case-insensitive)', async () => {
    const raw = JSON.stringify(payload(goodChange('lg_upper')));
    const sig = `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex').toUpperCase()}`;
    expect((await post(raw, { signature: sig })).status).toBe(200);
  });
});

describe('a signed delivery (POST)', () => {
  it('creates the lead in the URL business, with source meta_ads_sim, the externalId and the campaign and ad', async () => {
    const res = await send(payload(goodChange('lg_100')));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const leads = await Lead.find().lean();
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      source: 'meta_ads_sim',
      externalId: 'lg_100',
      agencyId: biz.agencyId,
      businessId: biz._id,
      contact: { name: 'Riya Demo', phone: '+919876543210', email: 'riya@example.com' },
      attribution: {
        utmSource: 'meta',
        utmMedium: 'paid_social',
        utmCampaign: 'Spring Homes',
        utmContent: 'Carousel A',
      },
      status: 'new',
    });
    expect(leads[0].message).toBe('what are you looking for: 2BHK near Sector 70');
  });

  it('accepts the exact bytes that were signed, however they are formatted (pretty, reordered keys, unicode escapes)', async () => {
    const raw = `{\n  "entry": [ { "changes": [ { "value": { "field_data": [ {"values":["Caf\\u00e9 Owner"],"name":"full_name"}, {"name":"email","values":["cafe@example.com"]} ], "leadgen_id": "lg_fmt" }, "field": "leadgen" } ] } ],\n  "object": "page"\n}   \n`;
    expect(raw).not.toBe(JSON.stringify(JSON.parse(raw)));
    const res = await post(raw);
    expect(res.status).toBe(200);
    expect((await Lead.findOne({ externalId: 'lg_fmt' }).lean()).contact.name).toBe('Café Owner');
  });

  it('several leads in one delivery; a change that cannot become a lead does not lose the others', async () => {
    const res = await send(
      payload(
        goodChange('lg_a'),
        leadgen('lg_b', [f('full_name', 'No Contact')]), // neither phone nor email
        goodChange('lg_c', {}),
        { field: 'something_else', value: { x: 1 } }, // not a lead: ignored
      ),
    );
    expect(res.status).toBe(200);
    expect((await Lead.find().lean()).map((l) => l.externalId).sort()).toEqual(['lg_a', 'lg_c']);
  });

  it('spam rules and duplicate linking still apply (same number again links to the first lead)', async () => {
    await send(payload(goodChange('lg_first')));
    await send(payload(goodChange('lg_second')));
    const [first, second] = await Lead.find().sort({ createdAt: 1, _id: 1 }).lean();
    expect(String(second.duplicateOf)).toBe(String(first._id));
  });

  it('a number from the fictional demo block makes a demo lead (no link can ever be built for it)', async () => {
    const res = await send(
      payload(
        leadgen('lg_demo', [f('full_name', 'Demo Person'), f('phone_number', '+910000012345')]),
      ),
    );
    expect(res.status).toBe(200);
    const lead = await Lead.findOne({ externalId: 'lg_demo' }).lean();
    expect(lead.contact).toMatchObject({ phone: '+910000012345', isDemo: true });
  });

  it('a real-looking number is not flagged demo', async () => {
    await send(payload(goodChange('lg_real')));
    expect((await Lead.findOne({ externalId: 'lg_real' }).lean()).contact.isDemo).toBe(false);
  });

  it('simulated payloads from the simulator module are accepted', async () => {
    const res = await send(buildSimulatedPayload({ leadgenId: 'lg_sim' }));
    expect(res.status).toBe(200);
    expect(await Lead.countDocuments({ externalId: 'lg_sim' })).toBe(1);
  });
});

describe('replays', () => {
  it('the same leadgen_id again is a success and creates no second lead', async () => {
    const body = payload(goodChange('lg_replay'));
    expect((await send(body)).status).toBe(200);
    expect((await send(body)).status).toBe(200);
    expect(await Lead.countDocuments()).toBe(1);
  });

  it('a replay with a different body (same id) still creates nothing new', async () => {
    await send(payload(goodChange('lg_same')));
    await send(
      payload(leadgen('lg_same', [f('full_name', 'Someone Else'), f('email', 'else@example.com')])),
    );
    const leads = await Lead.find().lean();
    expect(leads).toHaveLength(1);
    expect(leads[0].contact.name).toBe('Riya Demo');
  });

  it('eight simultaneous deliveries of one lead make exactly one', async () => {
    const raw = JSON.stringify(payload(goodChange('lg_race')));
    const results = await Promise.all(Array.from({ length: 8 }, () => post(raw)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await Lead.countDocuments()).toBe(1);
  });

  it('the same leadgen_id in two different businesses is two leads (dedupe is per business)', async () => {
    const raw = JSON.stringify(payload(goodChange('lg_shared')));
    await post(raw);
    await post(raw, { secret: OTHER_SECRET, business: other });
    expect(await Lead.countDocuments()).toBe(2);
  });
});

describe('failures all look the same', () => {
  const good = () => JSON.stringify(payload(goodChange('lg_never')));

  it('unknown business, wrong or missing or malformed signature, wrong secret, archived, no secret, unreadable body: one status, one body, nothing created', async () => {
    const baseline = await post(good(), { signature: 'sha256=' + '0'.repeat(64) });
    expect(baseline.status).toBe(401);
    const noSecret = await createBusiness(await createAgency());
    const archived = await withSecret(
      await createBusiness(await createAgency(), { isArchived: true }),
      SECRET,
    );
    const sigOf = (raw, s = SECRET) => signBody(Buffer.from(raw), s);
    const cases = [
      post(good(), { business: { _id: '64b000000000000000000001' } }),
      post(good(), { business: { _id: 'not-an-id' } }),
      post(good(), { signature: null }),
      post(good(), { signature: '' }),
      post(good(), { signature: sigOf(good()).replace('sha256=', 'sha1=') }),
      post(good(), { signature: sigOf(good()).slice(0, -2) }),
      post(good(), { signature: sigOf(good()).toUpperCase().replace('SHA256', 'sha256') + 'zz' }),
      post(good(), { signature: 'sha256=' + 'g'.repeat(64) }),
      post(good(), { secret: OTHER_SECRET }),
      post(good(), { business: noSecret }),
      post(good(), { business: archived }),
      // signed correctly, but unreadable:
      post('not json', {}),
      post('', {}),
      post('{"object":"page"}', {}),
      post(JSON.stringify({ object: 'user', entry: [{ changes: [] }] }), {}),
      post(JSON.stringify(payload(leadgen('', [f('full_name', 'x')]))), {}),
      post(
        JSON.stringify(
          payload({ field: 'leadgen', value: { leadgen_id: 'x', field_data: 'nope' } }),
        ),
        {},
      ),
    ];
    for (const [i, res] of (await Promise.all(cases)).entries()) {
      expect(res.status, `case ${i}`).toBe(401);
      expect(res.body, `case ${i}`).toEqual(baseline.body);
    }
    expect(await Lead.countDocuments()).toBe(0);
  });

  it('changing a single byte of a signed body, even only whitespace, is rejected', async () => {
    const raw = good();
    const signature = signBody(Buffer.from(raw), SECRET);
    for (const tampered of [
      raw.replace('Riya', 'Rita'),
      `${raw} `,
      raw.replace('{', '{ '),
      raw.replace('lg_never', 'lg_nevar'),
    ]) {
      expect((await post(tampered, { signature })).status).toBe(401);
    }
    expect(await Lead.countDocuments()).toBe(0);
  });

  it('a signature made over a re-serialised copy of the body is rejected (the raw bytes are what count)', async () => {
    const pretty = JSON.stringify(payload(goodChange('lg_never')), null, 2);
    const signature = signBody(Buffer.from(JSON.stringify(JSON.parse(pretty))), SECRET);
    expect((await post(pretty, { signature })).status).toBe(401);
  });

  it('a body over 64 KB is refused before anything is looked up, and creates nothing', async () => {
    const big = JSON.stringify(
      payload(goodChange('lg_big', { campaign_name: 'x'.repeat(70_000) })),
    );
    const res = await post(big);
    expect(res.status).toBe(400);
    expect(await Lead.countDocuments()).toBe(0);
  });
});

describe('verifyAndIngestMetaWebhook itself (the function the route and the simulator share)', () => {
  const raw = () => Buffer.from(JSON.stringify(payload(goodChange('lg_fn'))));
  const sigHeader = (r, s = SECRET) => ({ 'x-hub-signature-256': signBody(r, s) });

  it('every kind of failure throws the identical error: same code, same message', async () => {
    const noSecret = await createBusiness(await createAgency());
    const archived = await withSecret(
      await createBusiness(await createAgency(), { isArchived: true }),
      SECRET,
    );
    const id = String(biz._id);
    const r = raw();
    const attempts = [
      () => verifyAndIngestMetaWebhook(r, sigHeader(r), '64b000000000000000000001'),
      () => verifyAndIngestMetaWebhook(r, sigHeader(r), 'nope'),
      () => verifyAndIngestMetaWebhook(r, sigHeader(r), undefined),
      () => verifyAndIngestMetaWebhook(r, {}, id),
      () => verifyAndIngestMetaWebhook(r, { 'x-hub-signature-256': 'sha256=zz' }, id),
      () => verifyAndIngestMetaWebhook(r, sigHeader(r, 'wrong'), id),
      () => verifyAndIngestMetaWebhook(r, sigHeader(r), String(noSecret._id)),
      () => verifyAndIngestMetaWebhook(r, sigHeader(r), String(archived._id)),
      () => verifyAndIngestMetaWebhook(Buffer.from('nope'), sigHeader(Buffer.from('nope')), id),
      () =>
        verifyAndIngestMetaWebhook(
          Buffer.from('{"object":"user"}'),
          sigHeader(Buffer.from('{"object":"user"}')),
          id,
        ),
      () => verifyAndIngestMetaWebhook(null, {}, id),
    ];
    for (const [i, attempt] of attempts.entries()) {
      const err = await attempt().then(
        () => null,
        (e) => e,
      );
      expect(err, `case ${i}`).toMatchObject({
        name: 'AppError',
        code: 'UNAUTHENTICATED',
        status: 401,
        message: 'Webhook request rejected',
      });
      expect(err.details, `case ${i}`).toBeUndefined();
    }
  });

  it('every handshake failure throws the identical error', async () => {
    const noSecret = await createBusiness(await createAgency());
    const good = {
      'hub.mode': 'subscribe',
      'hub.verify_token': biz.meta.verifyToken,
      'hub.challenge': 'c',
    };
    const cases = [
      () => verifyHandshake('64b000000000000000000001', good),
      () => verifyHandshake(String(biz._id), { ...good, 'hub.verify_token': 'x' }),
      () =>
        verifyHandshake(String(noSecret._id), {
          ...good,
          'hub.verify_token': noSecret.meta.verifyToken,
        }),
      () => verifyHandshake(String(biz._id), {}),
    ];
    for (const run of cases) {
      expect(
        await run().then(
          () => null,
          (e) => e,
        ),
      ).toMatchObject({
        code: 'FORBIDDEN',
        status: 403,
        message: 'Webhook verification failed',
      });
    }
    expect(await verifyHandshake(String(biz._id), good)).toBe('c');
  });
});

describe('the rest of the API keeps its JSON parser', () => {
  it('the webhook route is the only one that reads raw bytes: a JSON login body still parses', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'x' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('rate limit', () => {
  it('the webhook has its own per-IP limit, applied before any lookup', async () => {
    const limited = createApp({ enableRateLimits: true, webhookPerMinute: 3 });
    const statuses = [];
    for (let i = 0; i < 5; i += 1) {
      statuses.push((await request(limited).get(path()).query({ 'hub.mode': 'subscribe' })).status);
    }
    expect(statuses).toEqual([403, 403, 403, 429, 429]);
  });

  it('deliveries are limited too, whatever their signature', async () => {
    const limited = createApp({ enableRateLimits: true, webhookPerMinute: 3 });
    const raw = JSON.stringify(payload(goodChange('lg_rl')));
    const statuses = [];
    for (let i = 0; i < 5; i += 1) {
      statuses.push(
        (
          await request(limited)
            .post(path())
            .set('Content-Type', 'application/json')
            .set('X-Hub-Signature-256', signBody(Buffer.from(raw), SECRET))
            .send(raw)
        ).status,
      );
    }
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
  });
});
