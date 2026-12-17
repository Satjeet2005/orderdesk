import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

// A server with a key, and the model module replaced: this file can never reach the real API.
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

import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { Job } from '../src/models/Job.js';
import { Lead } from '../src/models/Lead.js';
import { LeadTombstone } from '../src/models/LeadTombstone.js';
import { Reply } from '../src/models/Reply.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createUserWithRole } from './helpers/auth.js';
import { markSent } from '../src/services/replyService.js';
import { aiFixture, replyOutput } from './helpers/ai.js';

const app = createApp();
const call = (method, path, who, body) => {
  const r = request(app)[method](`/api/v1${path}`).set('Authorization', who.authHeader);
  return body === undefined ? r : r.send(body);
};

async function world(over = {}) {
  const f = await aiFixture(over);
  const staff = await createUserWithRole('business_staff', {
    agency: f.agency,
    business: f.business,
  });
  const owner = await createUserWithRole('business_owner', {
    agency: f.agency,
    business: f.business,
  });
  return { ...f, staff, owner };
}
const makeReply = async (w, text = 'Hello, we can help.') =>
  (await call('post', `/leads/${w.lead._id}/replies`, w.staff, { text })).body.reply;

beforeAll(async () => {
  await startDb();
  await Promise.all([Lead.init(), Reply.init(), Job.init()]);
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  generateJson.mockReset();
});

describe('POST /leads/:id/replies', () => {
  it('drafts with the model (mocked), 201, and the staff member is the author', async () => {
    const w = await world();
    generateJson.mockResolvedValue({
      json: replyOutput(),
      model: 'm',
      inputTokens: 1,
      outputTokens: 1,
    });
    const res = await call('post', `/leads/${w.lead._id}/replies`, w.staff, {
      channel: 'whatsapp',
    });
    expect(res.status).toBe(201);
    expect(res.body.reply).toMatchObject({
      origin: 'ai',
      status: 'draft',
      createdBy: String(w.staff.user._id),
    });
    expect(generateJson).toHaveBeenCalledTimes(1);
  });

  it('a hand-written reply never calls the model', async () => {
    const w = await world();
    const res = await call('post', `/leads/${w.lead._id}/replies`, w.staff, { text: 'Hi there' });
    expect(res.status).toBe(201);
    expect(res.body.reply.origin).toBe('manual');
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('rejects unknown fields, a bad channel and too-long text (400)', async () => {
    const w = await world();
    for (const body of [
      { channel: 'sms' },
      { instruction: 'x'.repeat(201) },
      { text: 'y'.repeat(1001) },
      { extra: 1 },
      { text: '' },
    ]) {
      expect(
        (await call('post', `/leads/${w.lead._id}/replies`, w.staff, body)).status,
        JSON.stringify(body).slice(0, 40),
      ).toBe(400);
    }
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('an ordinary agency gets 403 AI_NOT_ENABLED for a draft', async () => {
    const w = await world({ agency: {} });
    const res = await call('post', `/leads/${w.lead._id}/replies`, w.staff, {});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('AI_NOT_ENABLED');
  });
});

describe('GET /leads/:id/replies', () => {
  it('a stray row with this lead id but another agency is never listed (defence in depth)', async () => {
    const w = await world();
    const other = await aiFixture();
    await Reply.create({
      agencyId: other.agency._id,
      businessId: other.business._id,
      leadId: w.lead._id,
      channel: 'whatsapp',
      draftText: 'stray',
      origin: 'manual',
      createdBy: w.staff.user._id,
    });
    await makeReply(w, 'mine');
    const res = await call('get', `/leads/${w.lead._id}/replies`, w.staff);
    expect(res.body.replies.map((x) => x.text)).toEqual(['mine']);
  });

  it('lists newest first, with links, for this lead only', async () => {
    const w = await world();
    await makeReply(w, 'first');
    await makeReply(w, 'second');
    const other = await aiFixture();
    await Reply.create({
      agencyId: other.agency._id,
      businessId: other.business._id,
      leadId: other.lead._id,
      channel: 'whatsapp',
      draftText: 'other',
      origin: 'manual',
      createdBy: w.staff.user._id,
    });
    const res = await call('get', `/leads/${w.lead._id}/replies`, w.staff);
    expect(res.status).toBe(200);
    expect(res.body.replies.map((r) => r.text)).toEqual(['second', 'first']);
    expect(res.body.replies[0].link.url).toContain('https://wa.me/919876543210?text=second');
  });
});

describe('PATCH /replies/:id', () => {
  it('edits a draft: finalText changes, draftText stays, the link follows the new text', async () => {
    const w = await world();
    const r = await makeReply(w, 'original');
    const res = await call('patch', `/replies/${r.id}`, w.staff, { finalText: 'edited text' });
    expect(res.status).toBe(200);
    expect(res.body.reply).toMatchObject({
      draftText: 'original',
      finalText: 'edited text',
      text: 'edited text',
    });
    expect(res.body.reply.link.url).toContain('text=edited%20text');
  });

  it('a sent reply cannot be edited (409 REPLY_NOT_EDITABLE) and keeps its text', async () => {
    const w = await world();
    const r = await makeReply(w, 'original');
    await call('post', `/replies/${r.id}/mark-sent`, w.staff);
    const res = await call('patch', `/replies/${r.id}`, w.staff, { finalText: 'too late' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('REPLY_NOT_EDITABLE');
    expect((await Reply.findById(r.id).lean()).finalText).toBe('original');
  });

  it('rejects empty and unknown fields', async () => {
    const w = await world();
    const r = await makeReply(w);
    expect((await call('patch', `/replies/${r.id}`, w.staff, { finalText: '  ' })).status).toBe(
      400,
    );
    expect(
      (await call('patch', `/replies/${r.id}`, w.staff, { finalText: 'x', status: 'sent' })).status,
    ).toBe(400);
  });
});

describe('POST /replies/:id/opened', () => {
  it('records the first open only, and says nothing about delivery', async () => {
    const w = await world();
    const r = await makeReply(w);
    const a = await call('post', `/replies/${r.id}/opened`, w.staff, {});
    expect(a.status).toBe(200);
    const first = a.body.reply.openedAt;
    expect(first).toBeTruthy();
    expect(a.body.reply.status).toBe('draft');
    expect(a.body.reply.sentAt).toBeNull();
    expect((await Lead.findById(w.lead._id).lean()).firstResponseAt).toBeNull();
    const b = await call('post', `/replies/${r.id}/opened`, w.staff, {});
    expect(b.body.reply.openedAt).toBe(first);
  });

  it('a demo lead: no link in the DTO, and opened is 409 DEMO_NUMBER', async () => {
    const w = await world({
      lead: { contact: { name: 'Demo Lead', phone: '+910000012345', isDemo: true } },
    });
    const r = await makeReply(w);
    expect(r.link).toEqual({ url: null, disabledReason: 'demo_number' });
    const res = await call('post', `/replies/${r.id}/opened`, w.staff, {});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DEMO_NUMBER');
    expect((await Reply.findById(r.id).lean()).openedAt).toBeUndefined();
  });

  it('a lead with no phone cannot be opened on WhatsApp (409 NO_CONTACT_FOR_CHANNEL)', async () => {
    const w = await world({
      lead: {
        source: 'manual',
        consent: undefined,
        contact: { name: 'No Phone', email: 'np@example.com' },
      },
    });
    const r = await makeReply(w);
    expect(r.link).toEqual({ url: null, disabledReason: 'no_phone' });
    const res = await call('post', `/replies/${r.id}/opened`, w.staff, {});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NO_CONTACT_FOR_CHANNEL');
  });
});

describe('POST /replies/:id/mark-sent', () => {
  it('sets status, sentAt, sentBy, finalText, and the lead firstResponseAt', async () => {
    const w = await world();
    const r = await makeReply(w, 'the text');
    const res = await call('post', `/replies/${r.id}/mark-sent`, w.owner);
    expect(res.status).toBe(200);
    expect(res.body.reply).toMatchObject({
      status: 'sent',
      finalText: 'the text',
      sentBy: String(w.owner.user._id),
    });
    expect(res.body.reply.sentAt).toBeTruthy();
    const lead = await Lead.findById(w.lead._id).lean();
    expect(lead.firstResponseAt).toEqual(new Date(res.body.reply.sentAt));
  });

  it('keeps an earlier firstResponseAt (a call logged first stays the first response)', async () => {
    const w = await world();
    const early = new Date('2026-01-01T00:00:00Z');
    await Lead.updateOne({ _id: w.lead._id }, { firstResponseAt: early });
    const r = await makeReply(w);
    await call('post', `/replies/${r.id}/mark-sent`, w.staff);
    expect((await Lead.findById(w.lead._id).lean()).firstResponseAt).toEqual(early);
  });

  it('pressing it again returns the same reply and changes nothing', async () => {
    const w = await world();
    const r = await makeReply(w);
    const a = await call('post', `/replies/${r.id}/mark-sent`, w.staff);
    const b = await call('post', `/replies/${r.id}/mark-sent`, w.owner);
    expect(b.status).toBe(200);
    expect(b.body.reply.sentAt).toBe(a.body.reply.sentAt);
    expect(b.body.reply.sentBy).toBe(a.body.reply.sentBy);
  });

  it('ten parallel presses: one wins the transition, firstResponseAt is set once', async () => {
    const w = await world();
    const r = await makeReply(w);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => call('post', `/replies/${r.id}/mark-sent`, w.staff)),
    );
    expect(results.every((x) => x.status === 200)).toBe(true);
    expect(new Set(results.map((x) => x.body.reply.sentAt)).size).toBe(1);
    expect(await Reply.countDocuments({ status: 'sent' })).toBe(1);
  });

  it('a concurrent edit and send never lose the edited text: what was sent is what is stored', async () => {
    for (let i = 0; i < 6; i += 1) {
      const w = await world();
      const r = await makeReply(w, 'before');
      const [, sent] = await Promise.all([
        call('patch', `/replies/${r.id}`, w.staff, { finalText: 'after' }),
        call('post', `/replies/${r.id}/mark-sent`, w.staff),
      ]);
      expect(sent.status).toBe(200);
      const stored = await Reply.findById(r.id).lean();
      expect(stored.status).toBe('sent');
      expect(stored.finalText).toBe(sent.body.reply.text);
    }
  });

  it('an EDITED draft pressed by many people at once is sent exactly once (one sentAt, one sentBy)', async () => {
    const w = await world();
    const r = await makeReply(w, 'before');
    await call('patch', `/replies/${r.id}`, w.staff, { finalText: 'edited' });
    const who = [w.staff, w.owner];
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => call('post', `/replies/${r.id}/mark-sent`, who[i % 2])),
    );
    expect(results.every((x) => x.status === 200)).toBe(true);
    expect(new Set(results.map((x) => x.body.reply.sentAt)).size).toBe(1);
    expect(new Set(results.map((x) => x.body.reply.sentBy)).size).toBe(1);
  });

  it('an edit that lands between reading and sending is not overwritten: the edited text is what is sent', async () => {
    const w = await world();
    const r = await makeReply(w, 'before');
    const real = Reply.updateOne.bind(Reply);
    let injected = false;
    const spy = vi.spyOn(Reply, 'updateOne').mockImplementation((...args) => {
      if (!injected && args[1]?.status === 'sent') {
        injected = true;
        return Reply.collection
          .updateOne(
            { _id: new mongoose.Types.ObjectId(r.id) },
            { $set: { finalText: 'edited meanwhile' } },
          )
          .then(() => real(...args));
      }
      return real(...args);
    });
    try {
      const dto = await markSent(w.staff.user, r.id);
      expect(dto.text).toBe('edited meanwhile');
    } finally {
      spy.mockRestore();
    }
    expect(injected).toBe(true);
    expect((await Reply.findById(r.id).lean()).finalText).toBe('edited meanwhile');
  });

  it('if someone else sent it between reading and sending, their sentAt and sentBy stay (the draft status is in the filter)', async () => {
    const w = await world();
    const r = await makeReply(w, 'before');
    await call('patch', `/replies/${r.id}`, w.staff, { finalText: 'edited' });
    const first = new Date('2026-12-17T10:00:00.000Z');
    const real = Reply.updateOne.bind(Reply);
    let injected = false;
    const spy = vi.spyOn(Reply, 'updateOne').mockImplementation((...args) => {
      if (!injected && args[1]?.status === 'sent') {
        injected = true;
        return Reply.collection
          .updateOne(
            { _id: new mongoose.Types.ObjectId(r.id) },
            { $set: { status: 'sent', sentAt: first, sentBy: w.owner.user._id } },
          )
          .then(() => real(...args));
      }
      return real(...args);
    });
    try {
      await markSent(w.staff.user, r.id, { now: new Date('2026-12-17T10:05:00.000Z') });
    } finally {
      spy.mockRestore();
    }
    expect(injected).toBe(true);
    const stored = await Reply.findById(r.id).lean();
    expect(stored.sentAt).toEqual(first);
    expect(String(stored.sentBy)).toBe(String(w.owner.user._id));
  });

  it('works for a demo lead (the person did reply by other means), without a link', async () => {
    const w = await world({
      lead: { contact: { name: 'Demo Lead', phone: '+910000012345', isDemo: true } },
    });
    const r = await makeReply(w);
    const res = await call('post', `/replies/${r.id}/mark-sent`, w.staff);
    expect(res.status).toBe(200);
    expect(res.body.reply.link.url).toBeNull();
  });
});

describe('erasure covers replies and queued triage', () => {
  it('deleting a lead deletes its replies and its job, and nothing of another lead', async () => {
    const w = await world();
    const keep = await aiFixture();
    await Reply.create({
      agencyId: keep.agency._id,
      businessId: keep.business._id,
      leadId: keep.lead._id,
      channel: 'whatsapp',
      draftText: 'keep me',
      origin: 'manual',
      createdBy: w.staff.user._id,
    });
    await makeReply(w, 'secret words');
    await makeReply(w, 'more secret words');
    await Job.create({
      type: 'triage_lead',
      agencyId: w.agency._id,
      payload: { leadId: String(w.lead._id), origin: 'public' },
      dedupeKey: `triage:${w.lead._id}`,
      runAt: new Date(),
    });
    const res = await call('delete', `/leads/${w.lead._id}`, w.owner);
    expect(res.status).toBe(200);
    expect(await Reply.countDocuments({ leadId: w.lead._id })).toBe(0);
    expect(await Job.countDocuments({ dedupeKey: `triage:${w.lead._id}` })).toBe(0);
    expect(await Reply.countDocuments()).toBe(1);
    expect(JSON.stringify(await LeadTombstone.find().lean())).not.toContain('secret');
  });
});

describe('capabilities', () => {
  it('every business role can work replies (leads:work); an unauthenticated call is 401', async () => {
    const w = await world();
    expect(
      (await request(app).post(`/api/v1/leads/${w.lead._id}/replies`).send({ text: 'x' })).status,
    ).toBe(401);
    expect(
      (await call('post', `/leads/${w.lead._id}/replies`, w.owner, { text: 'x' })).status,
    ).toBe(201);
  });
});
