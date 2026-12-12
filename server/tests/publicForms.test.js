import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { Business } from '../src/models/Business.js';
import { Lead } from '../src/models/Lead.js';
import { issueRenderToken } from '../src/services/renderToken.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createAgency, createBusiness } from './helpers/auth.js';

const app = createApp();

let agency;
let biz;
const key = () => biz.form.publicKey;
const KEY_HEADER = 'Idempotency-Key';
let counter = 0;
const newKey = () => `idem-${Date.now()}-${(counter += 1)}-abcdef`;

const getForm = (formKey = key()) => request(app).get(`/api/v1/public/forms/${formKey}`);
// A token that was legitimately issued `ageMs` ago (so the 3 s rule can be exercised without sleeping).
const tokenAged = (ageMs, formKey = key()) =>
  issueRenderToken(formKey, new Date(Date.now() - ageMs));
const body = (over = {}) => ({
  contact: { name: 'Asha Rao', phone: '98765 43210' },
  message: 'I want a 2 BHK in Sector 70',
  consent: true,
  consentVersion: 1,
  renderToken: tokenAged(10_000),
  ...over,
});
const post = (b = body(), { formKey = key(), idem = newKey(), app: a = app } = {}) => {
  const req = request(a).post(`/api/v1/public/forms/${formKey}/submissions`);
  if (idem) req.set(KEY_HEADER, idem);
  return req.send(b);
};

beforeAll(async () => {
  await startDb();
  await Lead.init();
  await Business.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  agency = await createAgency();
  biz = await createBusiness(agency, { name: 'Northstar Test', vertical: 'real_estate' });
});

describe('GET /public/forms/:formKey', () => {
  it('returns display data and a render token, and nothing internal', async () => {
    const res = await getForm();
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body).sort()).toEqual(['business', 'form', 'renderToken']);
    expect(res.body).not.toHaveProperty('demo'); // DEMO_MODE is off here
    expect(res.body.business).toEqual({ name: 'Northstar Test', vertical: 'real_estate' });
    expect(Object.keys(res.body.form).sort()).toEqual([
      'askBudget',
      'askTimeline',
      'consentText',
      'consentVersion',
    ]);
    expect(res.body.form).toMatchObject({ askBudget: true, askTimeline: true, consentVersion: 1 });
    expect(res.body.form.consentText).toContain('Northstar Test');
    expect(typeof res.body.renderToken).toBe('string');
    const text = JSON.stringify(res.body);
    for (const id of [biz._id, agency._id, biz.form.publicKey])
      expect(text).not.toContain(String(id));
    expect(text).not.toMatch(/[a-f0-9]{24}/); // no ObjectId-shaped value at all
  });

  it('uses the business consent text and toggles when set', async () => {
    await Business.updateOne(
      { _id: biz._id },
      { 'form.consentText': 'Custom words.', 'form.consentVersion': 4, 'form.askBudget': false },
    );
    const res = await getForm();
    expect(res.body.form).toEqual({
      askBudget: false,
      askTimeline: true,
      consentText: 'Custom words.',
      consentVersion: 4,
    });
  });

  it('unknown, disabled and archived forms all answer with the SAME 404', async () => {
    const unknown = await getForm('does-not-exist-key-1234');
    await Business.updateOne({ _id: biz._id }, { 'form.isEnabled': false });
    const disabled = await getForm();
    await Business.updateOne({ _id: biz._id }, { 'form.isEnabled': true, isArchived: true });
    const archived = await getForm();
    for (const res of [unknown, disabled, archived]) expect(res.status).toBe(404);
    expect(disabled.body).toEqual(unknown.body);
    expect(archived.body).toEqual(unknown.body);
  });

  it('rejects unknown query parameters (400)', async () => {
    expect((await request(app).get(`/api/v1/public/forms/${key()}?x=1`)).status).toBe(400);
  });

  it('needs no login and does not touch the session (no cookie is set)', async () => {
    const res = await getForm();
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});

describe('POST /public/forms/:formKey/submissions', () => {
  it('creates a lead: 201 with exactly { ok: true }', async () => {
    const res = await post(
      body({
        budget: '50-60 lakh',
        timeline: 'within_3_months',
        attribution: {
          pageUrl: 'https://northstar.example/landing',
          utmSource: 'google',
          utmMedium: 'cpc',
          utmCampaign: 'spring',
          referrerHost: 'northstar.example',
        },
      }),
    );
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });

    const lead = await Lead.findOne({ businessId: biz._id }).lean();
    expect(lead).toMatchObject({
      source: 'web_form',
      isSpam: false,
      status: 'new',
      contact: { name: 'Asha Rao', phone: '+919876543210', isDemo: false },
      message: 'I want a 2 BHK in Sector 70',
      formAnswers: { budget: '50-60 lakh', timeline: 'within_3_months' },
      attribution: {
        pageUrl: 'https://northstar.example/landing',
        utmSource: 'google',
        utmMedium: 'cpc',
        utmCampaign: 'spring',
        referrerHost: 'northstar.example',
      },
      consent: { given: true, textVersion: 1 },
    });
    expect(String(lead.agencyId)).toBe(String(agency._id)); // scope comes from the form, not the body
  });

  it('keeps budget and timeline only when the business asks for them', async () => {
    await Business.updateOne({ _id: biz._id }, { 'form.askBudget': false });
    await post(body({ budget: '1 crore', timeline: 'later' }));
    const lead = await Lead.findOne({ businessId: biz._id }).lean();
    expect(lead.formAnswers).toEqual({ timeline: 'later' });
  });

  it('treats an untouched budget or timeline field (empty string) as not given', async () => {
    const res = await post(
      body({ budget: '', timeline: '', contact: { name: 'A', phone: '9876543210', email: '' } }),
    );
    expect(res.status).toBe(201);
    const lead = await Lead.findOne({ businessId: biz._id }).lean();
    expect(lead.formAnswers).toBeUndefined();
    expect(lead.contact.email).toBeUndefined();
  });

  it('a response never contains lead ids, internal ids or other data', async () => {
    for (const res of [await post(), await post(body({ message: 'second' }))]) {
      expect(Object.keys(res.body)).toEqual(['ok']);
      expect(JSON.stringify(res.body)).not.toMatch(/[a-f0-9]{24}/);
    }
  });

  describe('idempotency', () => {
    it('a replay with the same key returns 200 { ok: true } and creates nothing', async () => {
      const idem = newKey();
      const first = await post(body(), { idem });
      const again = await post(body(), { idem });
      expect([first.status, again.status]).toEqual([201, 200]);
      expect(again.body).toEqual({ ok: true });
      expect(await Lead.countDocuments()).toBe(1);
    });

    it('a replay with a DIFFERENT body still returns the original lead untouched', async () => {
      const idem = newKey();
      await post(body(), { idem });
      const again = await post(body({ message: 'something else entirely' }), { idem });
      expect(again.status).toBe(200);
      const leads = await Lead.find().lean();
      expect(leads).toHaveLength(1);
      expect(leads[0].message).toBe('I want a 2 BHK in Sector 70');
    });

    it('a replay still succeeds after the render token expired', async () => {
      const idem = newKey();
      await post(body(), { idem });
      const late = await post(body({ renderToken: tokenAged(13 * 3600_000) }), { idem });
      expect(late.status).toBe(200);
    });

    it('5 parallel submissions with the same key create exactly ONE lead (one 201, four 200)', async () => {
      const idem = newKey();
      const results = await Promise.all(Array.from({ length: 5 }, () => post(body(), { idem })));
      expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
      expect(await Lead.countDocuments()).toBe(1);
    });

    it('the same key on two different forms makes two leads', async () => {
      const other = await createBusiness(agency, { name: 'Other Biz' });
      const idem = newKey();
      await post(body(), { idem });
      const res = await post(body({ renderToken: tokenAged(10_000, other.form.publicKey) }), {
        idem,
        formKey: other.form.publicKey,
      });
      expect(res.status).toBe(201);
      expect(await Lead.countDocuments()).toBe(2);
    });

    it.each([[null], ['short'], ['a'.repeat(65)], ['has space in it!'], ['bad/slash/key1']])(
      'rejects a missing or malformed Idempotency-Key: %j',
      async (idem) => {
        const res = await post(body(), { idem });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(await Lead.countDocuments()).toBe(0);
      },
    );
  });

  describe('consent', () => {
    it.each([
      ['missing', (b) => delete b.consent],
      ['false', (b) => (b.consent = false)],
      ['a string', (b) => (b.consent = 'true')],
    ])('consent %s is rejected (400) and nothing is stored', async (_l, mutate) => {
      const b = body();
      mutate(b);
      const res = await post(b);
      expect(res.status).toBe(400);
      expect(await Lead.countDocuments()).toBe(0);
    });

    it('stores the consent version the visitor saw (1..current), rejects a version that does not exist', async () => {
      await Business.updateOne({ _id: biz._id }, { 'form.consentVersion': 3 });
      expect((await post(body({ consentVersion: 2 }))).status).toBe(201);
      expect((await Lead.findOne().lean()).consent.textVersion).toBe(2);
      expect((await post(body({ consentVersion: 4 }))).status).toBe(400);
      expect((await post(body({ consentVersion: 0 }))).status).toBe(400);
      expect(await Lead.countDocuments()).toBe(1);
    });
  });

  describe('anti-bot', () => {
    it('a filled honeypot is accepted (201, so the bot learns nothing) but stored as spam', async () => {
      const res = await post(body({ companyUrl: 'http://bot.example' }));
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ ok: true });
      const lead = await Lead.findOne().lean();
      expect(lead).toMatchObject({ isSpam: true, spamReason: 'honeypot' });
      expect(lead.ai.status).toBe('skipped');
    });

    it('a submission faster than 3 seconds is accepted but stored as spam (token age, measured by the server)', async () => {
      const res = await post(body({ renderToken: tokenAged(500) }));
      expect(res.status).toBe(201);
      expect(await Lead.findOne().lean()).toMatchObject({ isSpam: true, spamReason: 'too_fast' });
    });

    it('a token fetched from the API and used immediately is too fast', async () => {
      const { renderToken } = (await getForm()).body;
      await post(body({ renderToken }));
      expect(await Lead.findOne().lean()).toMatchObject({ isSpam: true, spamReason: 'too_fast' });
    });

    it('a token aged 3 seconds is not too fast', async () => {
      await post(body({ renderToken: tokenAged(3_100) }));
      expect((await Lead.findOne().lean()).isSpam).toBe(false);
    });

    it('a client-supplied renderedAt is not accepted (the server measures time itself)', async () => {
      const res = await post(body({ renderedAt: new Date(Date.now() - 60_000).toISOString() }));
      expect(res.status).toBe(400);
      expect(await Lead.countDocuments()).toBe(0);
    });

    it('a token older than 12 hours gets 400 FORM_EXPIRED so the page can fetch a new one', async () => {
      const res = await post(body({ renderToken: tokenAged(13 * 3600_000) }));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('FORM_EXPIRED');
      expect(await Lead.countDocuments()).toBe(0);
    });

    it('forged, truncated, missing and other-form tokens are 400, never stored', async () => {
      const other = await createBusiness(agency, { name: 'Other Biz' });
      const good = tokenAged(10_000);
      for (const renderToken of [
        good.slice(0, -3) + 'AAA',
        'garbage',
        tokenAged(10_000, other.form.publicKey),
      ]) {
        const res = await post(body({ renderToken }));
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      const missing = body();
      delete missing.renderToken;
      expect((await post(missing)).status).toBe(400);
      expect(await Lead.countDocuments()).toBe(0);
    });
  });

  describe('spam rules and phone handling', () => {
    it('an invalid phone with no email is stored as spam; with an email it is a normal lead', async () => {
      await post(body({ contact: { name: 'A', phone: '123' } }));
      await post(body({ contact: { name: 'B', phone: '123', email: 'b@example.com' } }));
      const leads = await Lead.find().sort({ createdAt: 1 }).lean();
      expect(leads.map((l) => [l.isSpam, l.spamReason])).toEqual([
        [true, 'invalid_phone'],
        [false, undefined],
      ]);
    });

    it('3 or more links make it spam', async () => {
      await post(body({ message: 'a.com b.com c.com' }));
      expect(await Lead.findOne().lean()).toMatchObject({
        isSpam: true,
        spamReason: 'too_many_urls',
      });
    });

    it('a second enquiry from the same number is linked as a possible duplicate', async () => {
      await post(body());
      await post(body({ message: 'following up' }));
      const [first, second] = await Lead.find().sort({ createdAt: 1 }).lean();
      expect(String(second.duplicateOf)).toBe(String(first._id));
    });
  });

  describe('validation and strictness', () => {
    it.each([
      ['unknown top-level key', (b) => (b.role = 'owner')],
      ['business or agency id in the body', (b) => (b.businessId = 'x'.repeat(24))],
      ['unknown contact key', (b) => (b.contact.extra = 1)],
      ['operator key', (b) => (b.contact.$ne = 'x')],
      ['dotted key', (b) => (b['a.b'] = 1)],
      ['empty name', (b) => (b.contact.name = '')],
      ['name over 80', (b) => (b.contact.name = 'a'.repeat(81))],
      ['missing phone', (b) => delete b.contact.phone],
      ['bad email', (b) => (b.contact.email = 'nope')],
      ['empty message', (b) => (b.message = '')],
      ['message over 2,000', (b) => (b.message = 'x'.repeat(2001))],
      ['unknown timeline', (b) => (b.timeline = 'someday')],
      ['unknown attribution key', (b) => (b.attribution = { evil: 'x' })],
    ])('rejects %s (400) and stores nothing', async (_l, mutate) => {
      const b = body();
      mutate(b);
      const res = await post(b);
      expect(res.status).toBe(400);
      expect(await Lead.countDocuments()).toBe(0);
    });

    it('validation errors never echo what was submitted', async () => {
      const res = await post(
        body({ contact: { name: 'Zed Zebra', phone: '9876543210', email: 'not-an-email-zed' } }),
      );
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toMatch(/Zed Zebra|9876543210|not-an-email-zed/);
    });

    it('cuts over-long attribution values instead of rejecting the visitor', async () => {
      const res = await post(body({ attribution: { utmCampaign: 'c'.repeat(400) } }));
      expect(res.status).toBe(201);
      expect((await Lead.findOne().lean()).attribution.utmCampaign).toHaveLength(100);
    });
  });

  describe('forms that are not available', () => {
    it('unknown, disabled and archived forms are the same 404 and store nothing', async () => {
      const unknown = await post(body(), { formKey: 'does-not-exist-key-1234' });
      await Business.updateOne({ _id: biz._id }, { 'form.isEnabled': false });
      const disabled = await post();
      await Business.updateOne({ _id: biz._id }, { 'form.isEnabled': true, isArchived: true });
      const archived = await post();
      for (const res of [unknown, disabled, archived]) expect(res.status).toBe(404);
      expect(disabled.body).toEqual(unknown.body);
      expect(archived.body).toEqual(unknown.body);
      expect(await Lead.countDocuments()).toBe(0);
    });

    it('a lead only ever lands in the business that owns the form key', async () => {
      const other = await createBusiness(agency, { name: 'Other Biz' });
      await post(body({ renderToken: tokenAged(10_000, other.form.publicKey) }), {
        formKey: other.form.publicKey,
      });
      expect(await Lead.countDocuments({ businessId: biz._id })).toBe(0);
      expect(await Lead.countDocuments({ businessId: other._id })).toBe(1);
    });
  });
});

describe('rate limits (limiters enabled)', () => {
  it('per IP: the submission after the limit is 429 RATE_LIMITED, and reading the form is not counted', async () => {
    const limited = createApp({ enableRateLimits: true, publicFormLimits: { perIpPerHour: 3 } });
    for (let i = 0; i < 3; i++) {
      expect((await post(body(), { app: limited })).status).toBe(201);
    }
    const blocked = await post(body(), { app: limited });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.headers.ratelimit ?? blocked.headers['ratelimit']).toBeDefined();
    expect(await Lead.countDocuments()).toBe(3);
    // GET is a different, lighter route: still served
    expect((await request(limited).get(`/api/v1/public/forms/${key()}`)).status).toBe(200);
  });

  it('per form: one form hitting its daily cap does not block another form', async () => {
    const limited = createApp({
      enableRateLimits: true,
      publicFormLimits: { perIpPerHour: 1000, perFormPerDay: 2 },
    });
    const other = await createBusiness(agency, { name: 'Other Biz' });
    for (let i = 0; i < 2; i++) expect((await post(body(), { app: limited })).status).toBe(201);
    const blocked = await post(body(), { app: limited });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    const fine = await post(body({ renderToken: tokenAged(10_000, other.form.publicKey) }), {
      app: limited,
      formKey: other.form.publicKey,
    });
    expect(fine.status).toBe(201);
  });

  it('requests for forms that do not exist do not consume any form’s allowance', async () => {
    const limited = createApp({
      enableRateLimits: true,
      publicFormLimits: { perIpPerHour: 1000, perFormPerDay: 1 },
    });
    for (let i = 0; i < 5; i++) {
      expect(
        (await post(body(), { app: limited, formKey: `nope-${i}-xxxxxxxxxxxxxxxx` })).status,
      ).toBe(404);
    }
    expect((await post(body(), { app: limited })).status).toBe(201);
  });
});
