import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { Business } from '../src/models/Business.js';
import { Lead } from '../src/models/Lead.js';
import { issueRenderToken } from '../src/services/renderToken.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { api as makeApi, buildWorld } from './helpers/world.js';

// Sprint 1 acceptance journey, through HTTP only (users and tenants come from the shared world
// helper; everything the journey does goes through the real routes):
//
//   owner reads the form key -> a visitor submits the public form (and the browser replays the
//   request) -> the lead is in the business inbox and on Today -> staff moves it -> firstResponseAt
//   is set once and never changes -> a stale second tab gets 409 -> users of another business and
//   of another agency get 404 for that lead and cannot change it.
const app = createApp();
const api = makeApi(app);
let w;

beforeAll(async () => {
  await startDb();
  await Lead.init();
  await Business.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  w = await buildWorld();
});

describe('Sprint 1 end-to-end journey', () => {
  it('form submission -> inbox -> staff moves it -> firstResponseAt once -> other tenants get 404', async () => {
    const A1 = String(w.a1._id);

    // 1. The owner finds the form key in Form settings (the staff cannot see this page).
    const settings = await api('get', `/businesses/${A1}/form`, w.ownerA1);
    expect(settings.status).toBe(200);
    expect((await api('get', `/businesses/${A1}/form`, w.staffA1)).status).toBe(403);
    const formKey = settings.body.form.publicKey;

    // 2. A visitor opens the hosted form (no login), then submits. A real token is "too fast"
    //    when used at once, so the submission carries a token legitimately issued 10 s ago.
    const form = await request(app).get(`/api/v1/public/forms/${formKey}`);
    expect(form.status).toBe(200);
    expect(typeof form.body.renderToken).toBe('string');
    const submission = {
      contact: { name: 'Journey Visitor', phone: '98765 43210' },
      message: 'I want a 2 BHK in Sector 70, budget 60 lakh',
      consent: true,
      consentVersion: form.body.consentVersion ?? 1,
      renderToken: issueRenderToken(formKey, new Date(Date.now() - 10_000)),
      attribution: { utmSource: 'google', utmMedium: 'cpc', utmCampaign: 'journey' },
    };
    const send = () =>
      request(app)
        .post(`/api/v1/public/forms/${formKey}/submissions`)
        .set('Idempotency-Key', 'journey-key-0001-abcdef')
        .send(submission);
    const first = await send();
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ ok: true });
    const replay = await send(); // double click / retry after a lost response
    expect(replay.status).toBe(200);
    expect(await Lead.countDocuments({ businessId: w.a1._id })).toBe(1);

    // 3. The lead is in the business inbox and on Today, waiting, with UTM stored and no reply yet.
    const inbox = await api('get', `/businesses/${A1}/leads?awaiting=true`, w.staffA1);
    expect(inbox.status).toBe(200);
    expect(inbox.body.data).toHaveLength(1);
    const lead = inbox.body.data[0];
    expect(lead).toMatchObject({
      status: 'new',
      source: 'web_form',
      firstResponseAt: null,
      allowedTransitions: ['contacted', 'lost'],
    });
    expect(lead.contact.name).toBe('Journey Visitor');
    const today = await api('get', `/businesses/${A1}/leads/today`, w.staffA1);
    expect(today.body.awaitingReply.data.map((l) => l.id)).toEqual([lead.id]);
    const detail = await api('get', `/leads/${lead.id}`, w.staffA1);
    expect(detail.body.lead.attribution).toMatchObject({
      utmSource: 'google',
      utmCampaign: 'journey',
    });

    // 4. Staff moves it out of "new": the first response is recorded, once.
    const moved = await api('post', `/leads/${lead.id}/transition`, w.staffA1, {
      to: 'contacted',
      expectedVersion: lead.version,
    });
    expect(moved.status).toBe(200);
    const answeredAt = moved.body.lead.firstResponseAt;
    expect(answeredAt).toEqual(expect.any(String));

    // 5. It never changes again: a call log and a later move leave the first response alone.
    const call = await api('post', `/leads/${lead.id}/notes`, w.staffA1, {
      type: 'call',
      text: 'Spoke to the visitor, site visit planned',
    });
    expect(call.status).toBe(201);
    expect(call.body.lead.firstResponseAt).toBe(answeredAt);
    const qualified = await api('post', `/leads/${lead.id}/transition`, w.staffA1, {
      to: 'qualified',
      expectedVersion: moved.body.lead.version,
    });
    expect(qualified.status).toBe(200);
    expect(qualified.body.lead.firstResponseAt).toBe(answeredAt);

    // 6. A second tab still holding the old version gets 409, and nothing is overwritten.
    const stale = await api('post', `/leads/${lead.id}/transition`, w.ownerA1, {
      to: 'lost',
      lostReason: 'bought_elsewhere',
      expectedVersion: lead.version,
    });
    expect(stale.status).toBe(409);
    expect((await Lead.findById(lead.id).lean()).status).toBe('qualified');

    // 7. It no longer waits for a reply anywhere.
    const after = await api('get', `/businesses/${A1}/leads?awaiting=true`, w.staffA1);
    expect(after.body.data).toEqual([]);
    expect(
      (await api('get', `/businesses/${A1}/leads/today`, w.staffA1)).body.awaitingReply.total,
    ).toBe(0);

    // 8. Other tenants: another business of the same agency and a user of another agency.
    //    404, identical to a lead that does not exist; and nothing about the lead changes.
    const missing = await api('get', `/leads/${'0'.repeat(24)}`, w.ownerA2);
    for (const actor of [w.ownerA2, w.ownerB1, w.adminB]) {
      const read = await api('get', `/leads/${lead.id}`, actor);
      expect(read.status).toBe(404);
      expect(read.body).toEqual(missing.body);
      const write = await api('post', `/leads/${lead.id}/transition`, actor, {
        to: 'won',
        expectedVersion: qualified.body.lead.version,
      });
      expect(write.status).toBe(404);
      expect((await api('get', `/businesses/${A1}/leads`, actor)).status).toBe(404);
    }
    const other = await api('get', `/businesses/${w.a2._id}/leads`, w.ownerA2);
    expect(other.body.data).toEqual([]); // the lead is in A1 only
    const final = await Lead.findById(lead.id).lean();
    expect(final.status).toBe('qualified');
    expect(final.version).toBe(qualified.body.lead.version);
  });
});
