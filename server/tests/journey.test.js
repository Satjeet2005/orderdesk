import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

// One server with a key and the model module replaced: this file can never reach the real API.
vi.mock('../src/config/env.js', async (importOriginal) => {
  const m = await importOriginal();
  return {
    ...m,
    env: Object.freeze({
      ...m.env,
      GEMINI_API_KEY: 'test-key-not-real',
      GEMINI_TIER: 'free',
      AI_MIN_INTERVAL_MS: 0,
    }),
  };
});
const generateJson = vi.hoisted(() => vi.fn());
vi.mock('../src/services/ai/llmService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generateJson,
}));

import request from 'supertest';
import { Job } from '../src/models/Job.js';
import { Lead } from '../src/models/Lead.js';
import { Reply } from '../src/models/Reply.js';
import { createWorker } from '../src/jobs/worker.js';
import { handlers } from '../src/jobs/handlers.js';
import { issueRenderToken } from '../src/services/renderToken.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createAgency, createBusiness, createUserWithRole } from './helpers/auth.js';
import { aiFixture, replyOutput, triageOutput } from './helpers/ai.js';
import {
  closeClients,
  connect,
  settle,
  startRealtimeServer,
  waitForEvent,
} from './helpers/realtime.js';

// The whole path of one enquiry, over real HTTP and a real socket, with only the model mocked:
// public form -> job -> triage -> lead updated -> socket event -> draft -> opened -> mark-sent
// (firstResponseAt, once) -> other tenants get 404 and hear nothing.

const NAME = 'Zorblax Quentin';
const PHONE_FORM = '98765 43210';
const MESSAGE =
  'unique-journey-marker 2BHK chahiye Sector 70 ke paas, budget 60 lakh tak, jaldi chahiye';
// Written here on purpose, not imported: a new key on an event must fail this file.
const EXACT = {
  'lead:created': ['businessId', 'createdAt', 'leadId', 'source'],
  'lead:triaged': ['businessId', 'language', 'leadId', 'score', 'urgency'],
  'lead:updated': ['assignedTo', 'businessId', 'leadId', 'status', 'updatedAt', 'version'],
};

const silent = { info() {}, warn() {}, error() {} };
let rt;
let f; // agency, business, owner, staff
let otherBusiness; // same agency, another business
let otherTenant; // another agency entirely
let http;

const as = (who) => (method, path, body) => {
  const r = http[method](`/api/v1${path}`).set('Authorization', who.authHeader);
  return body === undefined ? r : r.send(body);
};

beforeAll(async () => {
  await startDb();
  await Promise.all([Lead.init(), Reply.init(), Job.init()]);
  rt = await startRealtimeServer();
  http = {
    get: (p) => request(rt.url).get(p),
    post: (p) => request(rt.url).post(p),
    patch: (p) => request(rt.url).patch(p),
  };
});
afterAll(async () => {
  closeClients();
  await rt.stop();
  await stopDb();
});
beforeEach(async () => {
  await clearDb();
  generateJson.mockReset();
  generateJson.mockImplementation(async (request) => ({
    json: request.system.includes('draft a short reply') ? replyOutput() : triageOutput(),
    model: 'mock-model',
    inputTokens: 100,
    outputTokens: 40,
  }));
  const fx = await aiFixture({ lead: { message: 'seed lead, not part of the journey' } });
  await Lead.deleteMany({});
  const owner = await createUserWithRole('business_owner', {
    agency: fx.agency,
    business: fx.business,
  });
  const staff = await createUserWithRole('business_staff', {
    agency: fx.agency,
    business: fx.business,
  });
  f = { ...fx, owner, staff };
  const biz2 = await createBusiness(fx.agency, { name: 'Second Business' });
  otherBusiness = await createUserWithRole('business_owner', { agency: fx.agency, business: biz2 });
  otherTenant = await createUserWithRole('business_owner', {});
});

describe('the journey of one enquiry', () => {
  it('goes from the public form to a sent reply, and only the right people see it', async () => {
    // Three people are listening: the business owner, the owner of another business in the same agency,
    // and an owner in another agency.
    const mine = (await connect(rt.url, { token: f.owner.token })).socket;
    const sibling = (await connect(rt.url, { token: otherBusiness.token })).socket;
    const stranger = (await connect(rt.url, { token: otherTenant.token })).socket;
    expect(mine.connected && sibling.connected && stranger.connected).toBe(true);

    // 1. The visitor submits the public form (no sign-in). A render token proves the page was loaded.
    const key = f.business.form.publicKey;
    const token = issueRenderToken(key, new Date(Date.now() - 10_000));
    const submit = await request(rt.url)
      .post(`/api/v1/public/forms/${key}/submissions`)
      .set('Idempotency-Key', 'journey-idem-0001')
      .send({
        contact: { name: NAME, phone: PHONE_FORM },
        message: MESSAGE,
        consent: true,
        consentVersion: 1,
        renderToken: token,
      });
    expect(submit.status).toBeLessThan(300);

    // 2. A lead exists, pending, and a triage job holds ids only.
    const lead = await Lead.findOne({ businessId: f.business._id }).lean();
    expect(lead).toBeTruthy();
    expect(lead.source).toBe('web_form');
    expect(lead.ai.status).toBe('pending');
    const queued = await Job.find({ type: 'triage_lead' }).lean();
    expect(queued).toHaveLength(1);
    expect(queued[0].payload).toEqual({ leadId: String(lead._id), origin: 'public' });
    expect(JSON.stringify(queued[0])).not.toMatch(/Zorblax|98765|unique-journey-marker/);

    // 3. The owner's socket heard "created", with the allowed keys only.
    const created = await waitForEvent(mine, 'lead:created');
    expect(Object.keys(created).sort()).toEqual(EXACT['lead:created']);
    expect(created.leadId).toBe(String(lead._id));

    // 4. The worker runs the job: triage (mocked model) updates the lead.
    const worker = createWorker({ handlers, pollMs: 1000, logger: silent });
    expect(await worker.tick()).toBe(1);
    const triaged = await Lead.findById(lead._id).lean();
    expect(triaged.ai.status).toBe('done');
    expect(triaged.language).toBe('hinglish');
    expect(triaged.ai.extracted).toMatchObject({
      budgetMaxPaise: 600_000_000,
      timeline: 'within_2_weeks',
    });
    expect(triaged.ai.urgency).toBe('hot');
    expect(triaged.ai.reasons.length).toBeGreaterThan(0);
    expect((await Job.findOne({ type: 'triage_lead' }).lean()).status).toBe('done');
    expect(generateJson).toHaveBeenCalledTimes(1);

    // 5. ...and the socket event for it carries the allowed keys only.
    const triagedEvent = await waitForEvent(mine, 'lead:triaged');
    expect(Object.keys(triagedEvent).sort()).toEqual(EXACT['lead:triaged']);
    expect(triagedEvent).toMatchObject({
      leadId: String(lead._id),
      language: 'hinglish',
      urgency: 'hot',
    });

    // 6. The owner reads the lead over the API: the AI card values and their evidence are there.
    const detail = await as(f.owner)('get', `/leads/${lead._id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.lead.ai).toMatchObject({ status: 'done', urgency: 'hot' });

    // 7. Staff ask for a draft: the reply is a draft, linked to a wa.me address, and firstResponseAt is not set.
    const draft = await as(f.staff)('post', `/leads/${lead._id}/replies`, { channel: 'whatsapp' });
    expect(draft.status).toBe(201);
    const reply = draft.body.reply;
    expect(reply.status).toBe('draft');
    expect(reply.text).toMatch(/Namaste/);
    expect(reply.link.url).toContain('https://wa.me/919876543210?text=');
    expect((await Lead.findById(lead._id).lean()).firstResponseAt).toBeNull();

    // 8. Opening the link only records that it was opened.
    const opened = await as(f.staff)('post', `/replies/${reply.id}/opened`);
    expect(opened.status).toBe(200);
    expect(opened.body.reply.openedAt).toBeTruthy();
    expect((await Reply.findById(reply.id).lean()).status).toBe('draft');
    expect((await Lead.findById(lead._id).lean()).firstResponseAt).toBeNull();

    // 9. Mark-sent sets firstResponseAt, once. Pressing it again and in parallel changes nothing.
    const sent = await as(f.staff)('post', `/replies/${reply.id}/mark-sent`);
    expect(sent.status).toBe(200);
    expect(sent.body.reply.status).toBe('sent');
    const first = (await Lead.findById(lead._id).lean()).firstResponseAt;
    expect(first).toBeInstanceOf(Date);
    const again = await Promise.all(
      [1, 2, 3, 4].map(() => as(f.staff)('post', `/replies/${reply.id}/mark-sent`)),
    );
    expect(again.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect((await Lead.findById(lead._id).lean()).firstResponseAt).toEqual(first);
    const updated = await waitForEvent(mine, 'lead:updated');
    expect(Object.keys(updated).sort()).toEqual(EXACT['lead:updated']);
    await settle(200);
    expect(mine.events.filter((e) => e.event === 'lead:updated')).toHaveLength(1); // once, not five times

    // 10. A second draft, still unsent. Other tenants cannot see it, open it or send it: 404, the same
    //     answer as for something that does not exist.
    const second = (
      await as(f.staff)('post', `/leads/${lead._id}/replies`, { channel: 'whatsapp' })
    ).body.reply;
    expect(second.status).toBe('draft');
    const missing = '64b7f0f0f0f0f0f0f0f0f0f0';
    for (const who of [otherBusiness, otherTenant]) {
      const call = as(who);
      const codes = [];
      for (const [method, path, body] of [
        ['get', `/leads/${lead._id}`],
        ['get', `/leads/${lead._id}/replies`],
        ['post', `/leads/${lead._id}/replies`, { channel: 'whatsapp' }],
        ['post', `/replies/${second.id}/opened`],
        ['post', `/replies/${second.id}/mark-sent`],
        ['patch', `/replies/${second.id}`, { finalText: 'hijacked' }],
      ]) {
        const res = await call(method, path, body);
        expect(res.status, `${method} ${path}`).toBe(404);
        codes.push(res.body.error?.code);
      }
      expect(new Set(codes).size).toBe(1);
      const nothing = await call('get', `/leads/${missing}`);
      expect(nothing.status).toBe(404);
      expect(nothing.body.error?.code).toBe(codes[0]);
      expect(JSON.stringify((await call('get', '/leads')).body)).not.toContain(String(lead._id));
    }
    const untouched = await Reply.findById(second.id).lean();
    expect(untouched.status).toBe('draft');
    expect(untouched.openedAt ?? null).toBeNull();
    expect(untouched.finalText ?? null).toBeNull();

    // 11. Sending a second reply does not move firstResponseAt, and does not announce it again.
    expect((await as(f.staff)('post', `/replies/${second.id}/mark-sent`)).status).toBe(200);
    expect((await Lead.findById(lead._id).lean()).firstResponseAt).toEqual(first);
    await settle(200);
    expect(mine.events.filter((e) => e.event === 'lead:updated')).toHaveLength(1);

    // 12. Everything the owner's socket heard: only these three events, only the allowed keys, no personal data.
    expect([...new Set(mine.events.map((e) => e.event))].sort()).toEqual(Object.keys(EXACT).sort());
    for (const e of mine.events) expect(Object.keys(e.payload).sort()).toEqual(EXACT[e.event]);
    expect(JSON.stringify(mine.events)).not.toMatch(
      /Zorblax|98765|9876543210|unique-journey-marker|2BHK|summary/i,
    );

    // 13. Nobody else heard anything: not the other business of the same agency, not another agency.
    expect(sibling.events).toEqual([]);
    expect(stranger.events).toEqual([]);
  });
});
