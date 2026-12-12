import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { Lead, MAX_NOTES } from '../src/models/Lead.js';
import { LeadTombstone } from '../src/models/LeadTombstone.js';
import { addNote, deleteNote, markFirstResponse } from '../src/services/leadService.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createBusiness, createUserWithRole } from './helpers/auth.js';
import { api as makeApi, buildWorld } from './helpers/world.js';

const app = createApp();
const api = makeApi(app);
let w;
let n = 0;

const NOW = Date.now();
const mins = (m) => new Date(NOW - m * 60_000);
// A lead written straight to the database, with sane defaults and unique contact details.
const mk = (business, over = {}) => {
  n += 1;
  const { contact, ...rest } = over;
  return Lead.create({
    agencyId: business.agencyId,
    businessId: business._id,
    source: 'manual',
    contact: { name: `Person ${n}`, phone: `+9198765${String(10000 + n)}`, ...contact },
    message: `Enquiry number ${n}`,
    createdAt: mins(n),
    statusHistory: [{ status: 'new', at: mins(n), by: null }],
    ...rest,
  });
};
const listOf = (actor, businessId, qs = '') =>
  api('get', `/businesses/${businessId}/leads${qs}`, actor);
const names = (res) => res.body.data.map((l) => l.contact.name);

beforeAll(async () => {
  await startDb();
  await Lead.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  w = await buildWorld();
});

describe('GET /businesses/:id/leads: scope and shape', () => {
  it('an owner sees their business, an admin names the business, nobody sees another tenant', async () => {
    await mk(w.a1, { contact: { name: 'In A1' } });
    await mk(w.a2, { contact: { name: 'In A2' } });
    await mk(w.b1, { contact: { name: 'In B1' } });
    expect(names(await listOf(w.ownerA1, w.a1._id))).toEqual(['In A1']);
    expect(names(await listOf(w.staffA1, w.a1._id))).toEqual(['In A1']);
    expect(names(await listOf(w.adminA, w.a2._id))).toEqual(['In A2']);
    expect((await listOf(w.ownerA1, w.a2._id)).status).toBe(404);
    expect((await listOf(w.adminA, w.b1._id)).status).toBe(404);
  });

  it('rows carry the list fields, a truncated message, and no notes, history or internal secrets', async () => {
    await mk(w.a1, {
      message: 'x'.repeat(500),
      ai: { status: 'done', urgency: 'hot', score: 90, summary: 'Wants a flat', model: 'seed' },
      attribution: { utmCampaign: 'spring' },
      notes: [{ type: 'note', text: 'secret note', by: w.ownerA1.user._id, at: new Date() }],
    });
    const row = (await listOf(w.ownerA1, w.a1._id)).body.data[0];
    expect(row.messagePreview).toHaveLength(160);
    expect(row).toMatchObject({
      status: 'new',
      version: 0,
      campaign: 'spring',
      ai: { status: 'done', urgency: 'hot', score: 90, summary: 'Wants a flat', model: 'seed' },
    });
    expect(Object.keys(row)).not.toContain('notes');
    expect(Object.keys(row)).not.toContain('message');
    expect(JSON.stringify(row)).not.toContain('secret note');
    expect(Object.keys(row).sort()).toEqual(
      [
        'ai',
        'allowedTransitions',
        'assignedTo',
        'businessId',
        'campaign',
        'contact',
        'createdAt',
        'duplicateOf',
        'firstResponseAt',
        'id',
        'isSpam',
        'language',
        'manualChannel',
        'messagePreview',
        'nextFollowUpAt',
        'source',
        'spamReason',
        'status',
        'tags',
        'version',
      ].sort(),
    );
  });

  it('paginates with meta, clamps limit to 100 and rejects unknown or operator query keys', async () => {
    for (let i = 0; i < 5; i++) await mk(w.a1);
    const res = await listOf(w.ownerA1, w.a1._id, '?page=2&limit=2');
    expect(res.body.meta).toEqual({ page: 2, limit: 2, total: 5, totalPages: 3 });
    expect(res.body.data).toHaveLength(2);
    expect((await listOf(w.ownerA1, w.a1._id, '?limit=500')).body.meta.limit).toBe(100);
    for (const qs of [
      '?agencyId=x',
      '?status[$ne]=new',
      '?q[$regex]=.*',
      '?sort=password',
      '?status=bogus',
    ]) {
      expect((await listOf(w.ownerA1, w.a1._id, qs)).status, qs).toBe(400);
    }
  });
});

describe('GET /businesses/:id/leads: filters', () => {
  beforeEach(async () => {
    await mk(w.a1, {
      contact: { name: 'New Hot' },
      status: 'new',
      ai: { status: 'done', urgency: 'hot', score: 90 },
      source: 'web_form',
      consent: { given: true, textVersion: 1 },
      language: 'hinglish',
    });
    await mk(w.a1, {
      contact: { name: 'Contacted Warm' },
      status: 'contacted',
      ai: { status: 'done', urgency: 'warm', score: 60 },
      language: 'en',
      assignedTo: w.staffA1.user._id,
    });
    await mk(w.a1, {
      contact: { name: 'Lost Cold' },
      status: 'lost',
      ai: { status: 'done', urgency: 'cold', score: 20 },
      language: 'hi',
      source: 'csv_import',
    });
    await mk(w.a1, { contact: { name: 'Spammer' }, isSpam: true, spamReason: 'honeypot' });
    await mk(w.a1, {
      contact: { name: 'Repeat Caller' },
      duplicateOf: new mongoose.Types.ObjectId(),
    });
  });

  it('hides spam by default; spam=only and spam=include change that', async () => {
    expect(names(await listOf(w.ownerA1, w.a1._id))).not.toContain('Spammer');
    expect(names(await listOf(w.ownerA1, w.a1._id, '?spam=only'))).toEqual(['Spammer']);
    expect(names(await listOf(w.ownerA1, w.a1._id, '?spam=include'))).toContain('Spammer');
    expect((await listOf(w.ownerA1, w.a1._id, '?spam=include')).body.meta.total).toBe(5);
  });

  it.each([
    ['?status=new&sort=newest', ['New Hot', 'Repeat Caller']],
    ['?status=lost', ['Lost Cold']],
    ['?status=new&status=lost&sort=newest', ['New Hot', 'Lost Cold', 'Repeat Caller']],
    ['?urgency=hot', ['New Hot']],
    ['?urgency=warm&urgency=cold&sort=newest', ['Contacted Warm', 'Lost Cold']],
    ['?source=web_form', ['New Hot']],
    ['?source=csv_import', ['Lost Cold']],
    ['?language=hi', ['Lost Cold']],
    ['?duplicate=true', ['Repeat Caller']],
  ])('filter %s', async (qs, expected) => {
    expect(names(await listOf(w.ownerA1, w.a1._id, qs)).sort()).toEqual([...expected].sort());
  });

  it('filters by assignee, including "unassigned"', async () => {
    expect(names(await listOf(w.ownerA1, w.a1._id, `?assignedTo=${w.staffA1.user._id}`))).toEqual([
      'Contacted Warm',
    ]);
    expect((await listOf(w.ownerA1, w.a1._id, '?assignedTo=unassigned')).body.meta.total).toBe(3);
    // An assignee id from another tenant just matches nothing
    expect(
      (await listOf(w.ownerA1, w.a1._id, `?assignedTo=${w.ownerB1.user._id}`)).body.data,
    ).toEqual([]);
  });

  it('filters by created date range (from inclusive, to exclusive)', async () => {
    await clearDb();
    w = await buildWorld();
    const day = (d) => new Date(`2026-02-${d}T12:00:00Z`);
    for (const d of ['01', '02', '03', '04'])
      await mk(w.a1, { contact: { name: `Day ${d}` }, createdAt: day(d) });
    const q = (from, to) =>
      listOf(
        w.ownerA1,
        w.a1._id,
        `?sort=oldest_awaiting&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      );
    expect(names(await q('2026-02-02T12:00:00Z', '2026-02-04T12:00:00Z'))).toEqual([
      'Day 02',
      'Day 03',
    ]);
    expect(
      names(await listOf(w.ownerA1, w.a1._id, '?sort=oldest_awaiting&from=2026-02-03')),
    ).toEqual(['Day 03', 'Day 04']);
    expect(names(await listOf(w.ownerA1, w.a1._id, '?sort=oldest_awaiting&to=2026-02-02'))).toEqual(
      ['Day 01'],
    );
    expect((await listOf(w.ownerA1, w.a1._id, '?from=yesterday')).status).toBe(400);
  });
});

describe('GET /businesses/:id/leads: sort', () => {
  it('hot first (score, then newest), leads without a score last', async () => {
    await mk(w.a1, { contact: { name: 'Unscored new' } });
    await mk(w.a1, { contact: { name: 'Score 50' }, ai: { score: 50 } });
    await mk(w.a1, {
      contact: { name: 'Score 90 older' },
      ai: { score: 90 },
      createdAt: mins(500),
    });
    await mk(w.a1, { contact: { name: 'Score 90 newer' }, ai: { score: 90 }, createdAt: mins(0) });
    expect(names(await listOf(w.ownerA1, w.a1._id))).toEqual([
      'Score 90 newer',
      'Score 90 older',
      'Score 50',
      'Unscored new',
    ]);
  });

  it('newest, and oldest_awaiting (unanswered first, oldest first, answered after)', async () => {
    await mk(w.a1, { contact: { name: 'Old unanswered' }, createdAt: mins(300) });
    await mk(w.a1, { contact: { name: 'Newer unanswered' }, createdAt: mins(10) });
    await mk(w.a1, {
      contact: { name: 'Answered' },
      createdAt: mins(400),
      firstResponseAt: mins(390),
    });
    expect(names(await listOf(w.ownerA1, w.a1._id, '?sort=newest'))).toEqual([
      'Newer unanswered',
      'Old unanswered',
      'Answered',
    ]);
    expect(names(await listOf(w.ownerA1, w.a1._id, '?sort=oldest_awaiting'))).toEqual([
      'Old unanswered',
      'Newer unanswered',
      'Answered',
    ]);
  });

  it('pages never repeat or skip a lead even when every sort key ties (stable _id tiebreak)', async () => {
    const same = mins(5);
    for (let i = 0; i < 25; i++) await mk(w.a1, { createdAt: same, ai: { score: 70 } });
    for (const sort of ['hot', 'newest', 'oldest_awaiting']) {
      const seen = [];
      for (let page = 1; page <= 4; page++) {
        const res = await listOf(w.ownerA1, w.a1._id, `?sort=${sort}&limit=7&page=${page}`);
        seen.push(...res.body.data.map((l) => l.id));
      }
      expect(seen).toHaveLength(25);
      expect(new Set(seen).size, sort).toBe(25);
    }
  });
});

describe('GET /businesses/:id/leads: search', () => {
  beforeEach(async () => {
    await mk(w.a1, {
      contact: { name: 'Asha Rao', phone: '+919876543210', email: 'asha@example.com' },
      message: 'Need a 2 BHK in Sector 70',
    });
    await mk(w.a1, {
      contact: { name: 'Bunty Singh', phone: '+919811122233' },
      message: 'price for plot (urgent)?',
    });
    await mk(w.a1, { contact: { name: 'Charu' }, message: 'a.b*c literal text' });
    await mk(w.a2, {
      contact: { name: 'Asha Rao Other Business', phone: '+919876543210' },
      message: 'Sector 70 flat',
    });
    await mk(w.b1, {
      contact: { name: 'Asha Rao Other Agency', phone: '+919876543210' },
      message: 'Sector 70 flat',
    });
  });
  const search = (q, actor = w.ownerA1, business = w.a1) =>
    listOf(actor, business._id, `?q=${encodeURIComponent(q)}`);

  it('needs at least 2 characters (after trimming)', async () => {
    for (const q of ['a', ' a ', '']) {
      expect((await search(q)).status, JSON.stringify(q)).toBe(400);
    }
    expect((await search('as')).status).toBe(200);
  });

  it('matches name, email and message, case-insensitively', async () => {
    expect(names(await search('asha'))).toEqual(['Asha Rao']);
    expect(names(await search('ASHA@EXAMPLE'))).toEqual(['Asha Rao']);
    expect(names(await search('sector 70'))).toEqual(['Asha Rao']);
  });

  it('treats the text literally: regex characters match themselves and cannot break or widen the query', async () => {
    expect(names(await search('a.b*c'))).toEqual(['Charu']);
    expect(names(await search('.*'))).toEqual([]); // the text ".*" itself, not "everything"
    expect((await search('(urgent)?')).status).toBe(200);
    expect(names(await search('(urgent)?'))).toEqual(['Bunty Singh']);
    for (const q of ['[a-', '(((', '\\\\', '+?', '$ne']) {
      expect((await search(q)).status, q).toBe(200);
    }
    expect((await search('.*')).body.meta.total).toBe(0);
  });

  it('phone search normalises digits whatever the typed format', async () => {
    for (const q of [
      '98765 43210',
      '+91 98765-43210',
      '098765 43210',
      '(+91) 9876543210',
      '9876543210',
      '43210',
    ]) {
      expect(names(await search(q)), q).toEqual(['Asha Rao']);
    }
    expect(names(await search('98111'))).toEqual(['Bunty Singh']);
  });

  it('never leaks another business or agency, even when their data matches better', async () => {
    const mine = await search('asha');
    expect(names(mine)).toEqual(['Asha Rao']);
    expect(names(await search('asha', w.ownerA2, w.a2))).toEqual(['Asha Rao Other Business']);
    expect(names(await search('asha', w.adminA, w.a2))).toEqual(['Asha Rao Other Business']);
    expect(names(await search('asha', w.adminB, w.b1))).toEqual(['Asha Rao Other Agency']);
    expect((await search('asha', w.ownerA1, w.a2)).status).toBe(404);
  });

  it('combines with other filters and keeps pagination totals right', async () => {
    const res = await listOf(w.ownerA1, w.a1._id, '?q=asha&status=lost');
    expect(res.body.meta.total).toBe(0);
  });
});

describe('POST /businesses/:id/leads (manual)', () => {
  const body = {
    contact: { name: 'Walk In', phone: '98765 43210' },
    message: 'Came to the office',
  };

  it('creates a manual lead in the named business, by staff, owner or admin', async () => {
    const byStaff = await api('post', `/businesses/${w.a1._id}/leads`, w.staffA1, body);
    expect(byStaff.status).toBe(201);
    expect(byStaff.body.lead).toMatchObject({
      source: 'manual',
      status: 'new',
      isSpam: false,
      businessId: String(w.a1._id),
      contact: { name: 'Walk In', phone: '+919876543210', isDemo: false },
    });
    expect(
      (
        await api('post', `/businesses/${w.a1._id}/leads`, w.adminA, {
          ...body,
          contact: { name: 'B', phone: '9811122233' },
        })
      ).status,
    ).toBe(201);
    const stored = await Lead.find().lean();
    expect(stored.map((l) => String(l.businessId))).toEqual([String(w.a1._id), String(w.a1._id)]);
    expect(String(stored[0].statusHistory[0].by)).toBe(String(w.staffA1.user._id));
  });

  it('needs a valid phone or an email (a manual lead is never stored as spam)', async () => {
    for (const contact of [
      { name: 'A' },
      { name: 'A', phone: '123' },
      { name: 'A', phone: '+910000012345' },
    ]) {
      expect(
        (await api('post', `/businesses/${w.a1._id}/leads`, w.ownerA1, { contact })).status,
      ).toBe(400);
    }
    const ok = await api('post', `/businesses/${w.a1._id}/leads`, w.ownerA1, {
      contact: { name: 'A', email: 'a@example.com' },
    });
    expect(ok.status).toBe(201);
    expect(await Lead.countDocuments()).toBe(1);
  });

  it('links a possible duplicate (same number within 30 days)', async () => {
    const first = await api('post', `/businesses/${w.a1._id}/leads`, w.ownerA1, body);
    const second = await api('post', `/businesses/${w.a1._id}/leads`, w.ownerA1, body);
    expect(second.body.lead.duplicateOf).toBe(first.body.lead.id);
  });

  it('keeps how it arrived and what the person said (channel, budget, timeline), and nothing else changes', async () => {
    const res = await api('post', `/businesses/${w.a1._id}/leads`, w.staffA1, {
      ...body,
      channel: 'walk_in',
      budget: '50-60 lakh',
      timeline: 'within_3_months',
    });
    expect(res.status).toBe(201);
    expect(res.body.lead).toMatchObject({
      source: 'manual',
      manualChannel: 'walk_in',
      formAnswers: { budget: '50-60 lakh', timeline: 'within_3_months' },
    });
    const plain = await api('post', `/businesses/${w.a1._id}/leads`, w.staffA1, {
      contact: { name: 'No Extras', phone: '9811122244' },
    });
    expect(plain.body.lead).toMatchObject({ manualChannel: null, formAnswers: null });
    // an empty field is "not given", as on the public form
    const blank = await api('post', `/businesses/${w.a1._id}/leads`, w.staffA1, {
      contact: { name: 'Blank Extras', phone: '9811122255' },
      channel: '',
      budget: '',
      timeline: '',
    });
    expect(blank.status).toBe(201);
    expect(blank.body.lead).toMatchObject({ manualChannel: null, formAnswers: null });
  });

  it('rejects a channel, timeline or budget that is not allowed', async () => {
    for (const extra of [
      { channel: 'carrier_pigeon' },
      { channel: 'web_form' },
      { timeline: 'tomorrow' },
      { budget: 'x'.repeat(41) },
      { budget: 5 },
    ]) {
      const res = await api('post', `/businesses/${w.a1._id}/leads`, w.ownerA1, {
        ...body,
        ...extra,
      });
      expect(res.status).toBe(400);
    }
    expect(await Lead.countDocuments()).toBe(0);
  });

  describe('Idempotency-Key (a retry after a lost response)', () => {
    const send = (actor, key, businessId = w.a1._id, b = body) => {
      const req = request(app)
        .post(`/api/v1/businesses/${businessId}/leads`)
        .set('Authorization', actor.authHeader);
      if (key) req.set('Idempotency-Key', key);
      return req.send(b);
    };

    it('the same key returns the SAME lead (200) and creates nothing more', async () => {
      const first = await send(w.ownerA1, 'retry-key-0001');
      expect(first.status).toBe(201);
      const second = await send(w.ownerA1, 'retry-key-0001');
      expect(second.status).toBe(200);
      expect(second.body.lead.id).toBe(first.body.lead.id);
      expect(second.body.lead.duplicateOf).toBeNull(); // a retry is not "a duplicate of itself"
      expect(await Lead.countDocuments()).toBe(1);
    });

    it('five parallel sends with one key make exactly one lead', async () => {
      const all = await Promise.all(
        Array.from({ length: 5 }, () => send(w.ownerA1, 'race-key-0001')),
      );
      expect(all.filter((r) => r.status === 201)).toHaveLength(1);
      expect(all.filter((r) => r.status === 200)).toHaveLength(4);
      expect(await Lead.countDocuments()).toBe(1);
    });

    it('a different key with the same number is a new lead linked as a duplicate', async () => {
      const first = await send(w.ownerA1, 'key-aaaaaaaa-1');
      const second = await send(w.ownerA1, 'key-bbbbbbbb-2');
      expect(second.status).toBe(201);
      expect(second.body.lead.duplicateOf).toBe(first.body.lead.id);
    });

    it('the same key in another business is a different lead', async () => {
      await send(w.ownerA1, 'shared-key-0001');
      const other = await send(w.ownerA2, 'shared-key-0001', w.a2._id);
      expect(other.status).toBe(201);
      expect(await Lead.countDocuments()).toBe(2);
    });

    it('a malformed key is a 400; no key is fine', async () => {
      expect((await send(w.ownerA1, 'short')).status).toBe(400);
      expect((await send(w.ownerA1, 'has spaces in it!')).status).toBe(400);
      expect((await send(w.ownerA1, undefined)).status).toBe(201);
    });
  });

  it('can assign to an active member of the business, nobody else', async () => {
    const ok = await api('post', `/businesses/${w.a1._id}/leads`, w.ownerA1, {
      ...body,
      assignedTo: String(w.staffA1.user._id),
    });
    expect(ok.status).toBe(201);
    expect(ok.body.lead.assignedTo).toBe(String(w.staffA1.user._id));
    for (const bad of [
      w.ownerA2.user._id,
      w.ownerB1.user._id,
      w.adminA.user._id,
      new mongoose.Types.ObjectId(),
    ]) {
      const res = await api('post', `/businesses/${w.a1._id}/leads`, w.ownerA1, {
        ...body,
        assignedTo: String(bad),
      });
      expect(res.status).toBe(400);
    }
  });

  it('is refused for an archived business, and body keys that would change scope or state are rejected', async () => {
    const archived = await createBusiness(w.agencyA, { isArchived: true });
    expect((await api('post', `/businesses/${archived._id}/leads`, w.adminA, body)).status).toBe(
      409,
    );
    for (const extra of [
      { source: 'web_form' },
      { status: 'won' },
      { agencyId: String(w.agencyB._id) },
      { businessId: String(w.b1._id) },
      { firstResponseAt: new Date() },
    ]) {
      expect(
        (await api('post', `/businesses/${w.a1._id}/leads`, w.ownerA1, { ...body, ...extra }))
          .status,
      ).toBe(400);
    }
  });
});

describe('GET /leads/:id', () => {
  it('returns the detail with notes, history, activity and a name for every person', async () => {
    const lead = await mk(w.a1, {
      message: 'full message here',
      assignedTo: w.staffA1.user._id,
      notes: [{ type: 'note', text: 'hello', by: w.ownerA1.user._id, at: new Date() }],
      attribution: { utmSource: 'google', pageUrl: 'https://x.example/p' },
      formAnswers: { budget: '50 lakh', timeline: 'later' },
    });
    const res = await api('get', `/leads/${lead._id}`, w.staffA1);
    expect(res.status).toBe(200);
    expect(res.body.lead).toMatchObject({
      message: 'full message here',
      attribution: { utmSource: 'google' },
      formAnswers: { budget: '50 lakh', timeline: 'later' },
      notes: [{ type: 'note', text: 'hello', by: String(w.ownerA1.user._id), canDelete: false }],
    });
    expect(res.body.lead.people).toMatchObject({
      [String(w.staffA1.user._id)]: w.staffA1.user.name,
      [String(w.ownerA1.user._id)]: w.ownerA1.user.name,
    });
    expect(res.body.lead.statusHistory).toHaveLength(1);
  });

  it('is 404 for a malformed-but-valid id that does not exist, 400 for a malformed id', async () => {
    expect((await api('get', `/leads/${new mongoose.Types.ObjectId()}`, w.ownerA1)).status).toBe(
      404,
    );
    expect((await api('get', '/leads/not-an-id', w.ownerA1)).status).toBe(400);
  });
});

describe('PATCH /leads/:id', () => {
  it('assigns, tags, sets a follow-up and flags spam, recording activity for each real change', async () => {
    const lead = await mk(w.a1);
    const follow = new Date(NOW + 86_400_000).toISOString();
    const res = await api('patch', `/leads/${lead._id}`, w.staffA1, {
      assignedTo: String(w.ownerA1.user._id),
      tags: ['vip', 'Callback'],
      nextFollowUpAt: follow,
      isSpam: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.lead).toMatchObject({
      assignedTo: String(w.ownerA1.user._id),
      tags: ['vip', 'Callback'],
      isSpam: true,
      spamReason: 'manual',
      version: 0, // only status changes bump the version
    });
    expect(new Date(res.body.lead.nextFollowUpAt).toISOString()).toBe(follow);
    expect(res.body.lead.activity.map((a) => a.type).sort()).toEqual([
      'assigned',
      'follow_up_set',
      'spam_flagged',
    ]);
    expect(res.body.lead.activity.every((a) => a.by === String(w.staffA1.user._id))).toBe(true);
  });

  it('clearing: unassign, clear follow-up, un-flag spam, each recorded', async () => {
    const lead = await mk(w.a1, {
      assignedTo: w.staffA1.user._id,
      nextFollowUpAt: new Date(NOW + 1000),
      isSpam: true,
      spamReason: 'honeypot',
    });
    const res = await api('patch', `/leads/${lead._id}`, w.ownerA1, {
      assignedTo: null,
      nextFollowUpAt: null,
      isSpam: false,
    });
    expect(res.body.lead).toMatchObject({
      assignedTo: null,
      nextFollowUpAt: null,
      isSpam: false,
      spamReason: null,
    });
    expect(res.body.lead.activity.map((a) => a.type).sort()).toEqual([
      'follow_up_cleared',
      'spam_cleared',
      'unassigned',
    ]);
  });

  it('a patch that changes nothing records no activity', async () => {
    const lead = await mk(w.a1, { isSpam: false });
    const res = await api('patch', `/leads/${lead._id}`, w.ownerA1, {
      isSpam: false,
      assignedTo: null,
      nextFollowUpAt: null,
    });
    expect(res.status).toBe(200);
    expect(res.body.lead.activity).toEqual([]);
  });

  it('keeps only the last 200 activity entries', async () => {
    const lead = await mk(w.a1);
    for (let i = 0; i < 3; i++)
      await api('patch', `/leads/${lead._id}`, w.ownerA1, { isSpam: i % 2 === 0 });
    const full = Array.from({ length: 199 }, () => ({
      type: 'spam_flagged',
      at: new Date(),
      by: null,
    }));
    await Lead.updateOne({ _id: lead._id }, { $set: { activity: full } });
    await api('patch', `/leads/${lead._id}`, w.ownerA1, {
      assignedTo: String(w.staffA1.user._id),
      nextFollowUpAt: new Date(NOW + 5000).toISOString(),
    });
    expect((await Lead.findById(lead._id).lean()).activity).toHaveLength(200);
  });

  it('assignee must be an ACTIVE member of the lead’s business, with one identical answer for every bad case', async () => {
    const lead = await mk(w.a1);
    const inactive = await createUserWithRole('business_staff', {
      agency: w.agencyA,
      business: w.a1,
      fields: { isActive: false },
    });
    const bodies = [];
    for (const bad of [
      inactive.user._id,
      w.ownerA2.user._id,
      w.ownerB1.user._id,
      w.adminA.user._id,
      new mongoose.Types.ObjectId(),
    ]) {
      const res = await api('patch', `/leads/${lead._id}`, w.ownerA1, { assignedTo: String(bad) });
      expect(res.status).toBe(400);
      bodies.push(res.body);
    }
    for (const b of bodies) expect(b).toEqual(bodies[0]);
    expect((await Lead.findById(lead._id).lean()).assignedTo).toBeNull();
  });

  it.each([
    ['empty body', {}],
    ['status (only the transition route changes it)', { status: 'won' }],
    ['version', { version: 9 }],
    ['firstResponseAt', { firstResponseAt: new Date() }],
    ['contact', { contact: { name: 'x' } }],
    ['agencyId', { agencyId: 'a'.repeat(24) }],
    ['11 tags', { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }],
    ['duplicate tags (any case)', { tags: ['VIP', 'vip'] }],
    ['empty tag', { tags: [''] }],
    ['bad date', { nextFollowUpAt: 'tomorrow' }],
    ['non-boolean isSpam', { isSpam: 'yes' }],
  ])('rejects %s (400) and changes nothing', async (_l, patch) => {
    const lead = await mk(w.a1);
    const before = await Lead.findById(lead._id).lean();
    expect((await api('patch', `/leads/${lead._id}`, w.ownerA1, patch)).status).toBe(400);
    expect(await Lead.findById(lead._id).lean()).toEqual(before);
  });
});

describe('notes and call logs', () => {
  it('adds a note and a call; only a call sets firstResponseAt, and only once', async () => {
    const lead = await mk(w.a1);
    const note = await api('post', `/leads/${lead._id}/notes`, w.staffA1, {
      type: 'note',
      text: 'Left a message',
    });
    expect(note.status).toBe(201);
    expect(note.body.lead.firstResponseAt).toBeNull();
    expect(note.body.lead.notes[0]).toMatchObject({
      type: 'note',
      text: 'Left a message',
      canDelete: true,
    });

    const call1 = await api('post', `/leads/${lead._id}/notes`, w.staffA1, {
      type: 'call',
      text: 'Spoke for 5 min',
    });
    const first = call1.body.lead.firstResponseAt;
    expect(first).not.toBeNull();
    const created = call1.body.lead.notes.find((x) => x.type === 'call');
    expect(new Date(first).getTime()).toBe(new Date(created.at).getTime());

    const call2 = await api('post', `/leads/${lead._id}/notes`, w.ownerA1, {
      type: 'call',
      text: 'Second call',
    });
    expect(call2.body.lead.firstResponseAt).toBe(first);
    expect(call2.body.lead.notes).toHaveLength(3);
  });

  it('text that looks like a field path or an operator is stored literally, for notes and calls', async () => {
    const lead = await mk(w.a1);
    for (const [type, text] of [
      ['call', '$firstResponseAt'],
      ['call', '$$ROOT'],
      ['note', '$notes'],
      ['call', '{"$set": {"status": "won"}}'],
    ]) {
      expect(
        (await api('post', `/leads/${lead._id}/notes`, w.staffA1, { type, text })).status,
      ).toBe(201);
    }
    const stored = await Lead.findById(lead._id).lean();
    expect(stored.notes.map((x) => x.text)).toEqual([
      '$firstResponseAt',
      '$$ROOT',
      '$notes',
      '{"$set": {"status": "won"}}',
    ]);
    expect(stored.status).toBe('new');
    expect(stored.firstResponseAt).toBeInstanceOf(Date);
  });

  it('logging a call does not change the status', async () => {
    const lead = await mk(w.a1);
    const res = await api('post', `/leads/${lead._id}/notes`, w.staffA1, {
      type: 'call',
      text: 'hi',
    });
    expect(res.body.lead).toMatchObject({ status: 'new', version: 0 });
  });

  it('firstResponseAt is set exactly once under concurrency (service level, 20 racers, repeated 10 times)', async () => {
    for (let round = 0; round < 10; round++) {
      const lead = await mk(w.a1);
      const scope = { _id: lead._id, agencyId: lead.agencyId, businessId: lead.businessId };
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) => markFirstResponse(scope, new Date(NOW + i * 1000))),
      );
      expect(results.filter(Boolean), `round ${round}`).toHaveLength(1);
      const stored = (await Lead.findById(lead._id).lean()).firstResponseAt.getTime();
      expect(stored).toBeGreaterThanOrEqual(NOW);
      // later callers never overwrite it
      expect(await markFirstResponse(scope, new Date(NOW + 999_999))).toBe(false);
      expect((await Lead.findById(lead._id).lean()).firstResponseAt.getTime()).toBe(stored);
    }
  });

  it('10 concurrent call logs over HTTP leave one firstResponseAt, equal to one of the calls', async () => {
    const lead = await mk(w.a1);
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        api('post', `/leads/${lead._id}/notes`, w.staffA1, { type: 'call', text: `call ${i}` }),
      ),
    );
    const stored = await Lead.findById(lead._id).lean();
    expect(stored.notes).toHaveLength(10);
    expect(stored.notes.map((x) => x.at.getTime())).toContain(stored.firstResponseAt.getTime());
  });

  it('the cap of 200 holds atomically: 215 racing adds produce exactly 200 notes', async () => {
    const lead = await mk(w.a1);
    const results = await Promise.allSettled(
      Array.from({ length: 215 }, (_, i) =>
        addNote(
          w.staffA1.user && {
            id: String(w.staffA1.user._id),
            role: 'business_staff',
            agencyId: String(w.agencyA._id),
            businessId: String(w.a1._id),
          },
          lead._id,
          { type: 'note', text: `n${i}` },
        ),
      ),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const full = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(MAX_NOTES);
    expect(full).toHaveLength(15);
    expect(full.every((r) => r.reason.code === 'NOTE_LIMIT_REACHED')).toBe(true);
    expect((await Lead.findById(lead._id).lean()).notes).toHaveLength(MAX_NOTES);
  });

  it('a full lead answers 409 NOTE_LIMIT_REACHED over HTTP, and a call on it does not set firstResponseAt', async () => {
    const lead = await mk(w.a1, {
      notes: Array.from({ length: MAX_NOTES }, (_, i) => ({
        type: 'note',
        text: `n${i}`,
        by: w.ownerA1.user._id,
        at: new Date(),
      })),
    });
    const res = await api('post', `/leads/${lead._id}/notes`, w.staffA1, {
      type: 'call',
      text: 'one more',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOTE_LIMIT_REACHED');
    const stored = await Lead.findById(lead._id).lean();
    expect(stored.notes).toHaveLength(MAX_NOTES);
    expect(stored.firstResponseAt).toBeNull();
  });

  it.each([
    ['empty text', { type: 'note', text: '   ' }],
    ['1,001 characters', { type: 'note', text: 'x'.repeat(1001) }],
    ['unknown type', { type: 'sms', text: 'hi' }],
    ['extra key', { type: 'note', text: 'hi', by: 'someone' }],
  ])('rejects %s (400)', async (_l, payload) => {
    const lead = await mk(w.a1);
    expect((await api('post', `/leads/${lead._id}/notes`, w.staffA1, payload)).status).toBe(400);
    expect((await Lead.findById(lead._id).lean()).notes).toHaveLength(0);
  });
});

describe('deleting a note: author only, within 10 minutes', () => {
  const actorOf = (a) => ({
    id: String(a.user._id),
    role: a.user.role,
    agencyId: String(a.agency._id),
    businessId: a.business ? String(a.business._id) : null,
  });
  const withNote = async (by, at) => {
    const lead = await mk(w.a1, {
      notes: [{ type: 'call', text: 'to delete', by: by.user._id, at }],
    });
    return { lead, noteId: String(lead.notes[0]._id) };
  };

  it('the author can delete a fresh note over HTTP; it is recorded in activity', async () => {
    const lead = await mk(w.a1);
    const added = await api('post', `/leads/${lead._id}/notes`, w.staffA1, {
      type: 'note',
      text: 'oops',
    });
    const noteId = added.body.lead.notes[0].id;
    const res = await api('delete', `/leads/${lead._id}/notes/${noteId}`, w.staffA1);
    expect(res.status).toBe(200);
    expect(res.body.lead.notes).toEqual([]);
    expect(res.body.lead.activity).toMatchObject([
      { type: 'note_deleted', by: String(w.staffA1.user._id) },
    ]);
  });

  it('just inside 10 minutes works, just outside is refused (HTTP, backdated notes)', async () => {
    const inside = await withNote(w.staffA1, new Date(Date.now() - (10 * 60_000 - 5_000)));
    expect(
      (await api('delete', `/leads/${inside.lead._id}/notes/${inside.noteId}`, w.staffA1)).status,
    ).toBe(200);
    const outside = await withNote(w.staffA1, new Date(Date.now() - (10 * 60_000 + 5_000)));
    const res = await api(
      'delete',
      `/leads/${outside.lead._id}/notes/${outside.noteId}`,
      w.staffA1,
    );
    expect(res.status).toBe(403);
    expect((await Lead.findById(outside.lead._id).lean()).notes).toHaveLength(1);
  });

  it('the boundary is exact: 10:00.000 is allowed, one millisecond more is not (service level, injected clock)', async () => {
    const at = new Date('2026-03-10T10:00:00.000Z');
    const a = await withNote(w.staffA1, at);
    await expect(
      deleteNote(actorOf(w.staffA1), a.lead._id, a.noteId, new Date(at.getTime() + 600_000)),
    ).resolves.toBeTruthy();
    const b = await withNote(w.staffA1, at);
    await expect(
      deleteNote(actorOf(w.staffA1), b.lead._id, b.noteId, new Date(at.getTime() + 600_001)),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('nobody else can delete it: not another staff member, not the owner, not an admin', async () => {
    const { lead, noteId } = await withNote(w.staffA1, new Date());
    for (const other of [w.ownerA1, w.adminA]) {
      const res = await api('delete', `/leads/${lead._id}/notes/${noteId}`, other);
      expect(res.status).toBe(403);
    }
    const extraStaff = await createUserWithRole('business_staff', {
      agency: w.agencyA,
      business: w.a1,
    });
    expect((await api('delete', `/leads/${lead._id}/notes/${noteId}`, extraStaff)).status).toBe(
      403,
    );
    expect((await Lead.findById(lead._id).lean()).notes).toHaveLength(1);
  });

  it('an unknown note id is 404; deleting a call note keeps firstResponseAt', async () => {
    const lead = await mk(w.a1);
    const added = await api('post', `/leads/${lead._id}/notes`, w.staffA1, {
      type: 'call',
      text: 'spoke',
    });
    const first = added.body.lead.firstResponseAt;
    expect(
      (await api('delete', `/leads/${lead._id}/notes/${new mongoose.Types.ObjectId()}`, w.staffA1))
        .status,
    ).toBe(404);
    const del = await api(
      'delete',
      `/leads/${lead._id}/notes/${added.body.lead.notes[0].id}`,
      w.staffA1,
    );
    expect(del.body.lead.firstResponseAt).toBe(first);
  });

  it('canDelete in the detail reflects author and window', async () => {
    const fresh = await withNote(w.staffA1, new Date());
    const old = await withNote(w.staffA1, new Date(Date.now() - 11 * 60_000));
    const get = async (l, who) =>
      (await api('get', `/leads/${l.lead._id}`, who)).body.lead.notes[0].canDelete;
    expect(await get(fresh, w.staffA1)).toBe(true);
    expect(await get(fresh, w.ownerA1)).toBe(false);
    expect(await get(old, w.staffA1)).toBe(false);
  });
});

describe('GET /businesses/:id/leads/today', () => {
  it('awaiting first reply = status new, not spam, no firstResponseAt; oldest first, with its age', async () => {
    await mk(w.a1, { contact: { name: 'Newer' }, createdAt: mins(10) });
    await mk(w.a1, { contact: { name: 'Oldest' }, createdAt: mins(300) });
    await mk(w.a1, { contact: { name: 'Spam' }, createdAt: mins(400), isSpam: true });
    await mk(w.a1, {
      contact: { name: 'Answered' },
      createdAt: mins(500),
      firstResponseAt: mins(490),
    });
    await mk(w.a1, { contact: { name: 'Contacted' }, createdAt: mins(600), status: 'contacted' });
    await mk(w.a2, { contact: { name: 'Other business' }, createdAt: mins(700) });
    const res = await api('get', `/businesses/${w.a1._id}/leads/today`, w.staffA1);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.awaitingReply.data.map((l) => l.contact.name)).toEqual(['Oldest', 'Newer']);
    expect(res.body.awaitingReply.total).toBe(2);
    const asOf = new Date(res.body.asOf).getTime();
    for (const l of res.body.awaitingReply.data) {
      expect(l.awaitingForMs).toBe(asOf - new Date(l.createdAt).getTime());
    }
    expect(res.body.awaitingReply.data[0].awaitingForMs).toBeGreaterThan(299 * 60_000);
  });

  it('follow-ups due = nextFollowUpAt <= now and status not won/lost; soonest first', async () => {
    await mk(w.a1, {
      contact: { name: 'Due later' },
      nextFollowUpAt: mins(5),
      status: 'contacted',
    });
    await mk(w.a1, {
      contact: { name: 'Due earliest' },
      nextFollowUpAt: mins(500),
      status: 'qualified',
    });
    await mk(w.a1, {
      contact: { name: 'Future' },
      nextFollowUpAt: new Date(NOW + 3_600_000),
      status: 'contacted',
    });
    await mk(w.a1, { contact: { name: 'Won' }, nextFollowUpAt: mins(50), status: 'won' });
    await mk(w.a1, { contact: { name: 'Lost' }, nextFollowUpAt: mins(50), status: 'lost' });
    await mk(w.a1, { contact: { name: 'No follow-up' }, status: 'contacted' });
    await mk(w.a2, { contact: { name: 'Other business' }, nextFollowUpAt: mins(50) });
    const res = await api('get', `/businesses/${w.a1._id}/leads/today`, w.ownerA1);
    expect(res.body.followUpsDue.data.map((l) => l.contact.name)).toEqual([
      'Due earliest',
      'Due later',
    ]);
    expect(res.body.followUpsDue.total).toBe(2);
  });

  it('a follow-up exactly at "now" is due (inclusive); one a moment later is not (service clock)', async () => {
    const { todayQueue } = await import('../src/services/leadService.js');
    const at = new Date('2026-03-10T10:00:00.000Z');
    await mk(w.a1, { contact: { name: 'Exactly now' }, nextFollowUpAt: at, status: 'contacted' });
    await mk(w.a1, {
      contact: { name: 'One ms later' },
      nextFollowUpAt: new Date(at.getTime() + 1),
      status: 'contacted',
    });
    const actor = {
      id: String(w.ownerA1.user._id),
      role: 'business_owner',
      agencyId: String(w.agencyA._id),
      businessId: String(w.a1._id),
    };
    const out = await todayQueue(actor, w.a1._id, at);
    expect(out.followUpsDue.data.map((l) => l.contact.name)).toEqual(['Exactly now']);
  });

  it('is scoped: another tenant gets 404', async () => {
    expect((await api('get', `/businesses/${w.a1._id}/leads/today`, w.ownerA2)).status).toBe(404);
    expect((await api('get', `/businesses/${w.a1._id}/leads/today`, w.adminB)).status).toBe(404);
  });
});

describe('DELETE /leads/:id (erasure)', () => {
  it('owner and admin can erase; the lead is gone and only a tombstone with no personal data remains', async () => {
    const lead = await mk(w.a1, {
      contact: { name: 'Zed Zebra', phone: '+919876599999', email: 'zed@example.com' },
      message: 'private enquiry words',
      attribution: { utmCampaign: 'secret-campaign', pageUrl: 'https://x.example/p' },
      notes: [{ type: 'note', text: 'private note text', by: w.ownerA1.user._id, at: new Date() }],
      tags: ['private-tag'],
      source: 'meta_ads_sim',
    });
    const res = await api('delete', `/leads/${lead._id}`, w.ownerA1);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(await Lead.findById(lead._id)).toBeNull();

    const tombs = await LeadTombstone.find().lean();
    expect(tombs).toHaveLength(1);
    expect(Object.keys(tombs[0]).sort()).toEqual(
      [
        '__v',
        '_id',
        'agencyId',
        'businessId',
        'createdAtOriginal',
        'deletedAt',
        'deletedBy',
        'reason',
        'source',
      ].sort(),
    );
    expect(tombs[0]).toMatchObject({ source: 'meta_ads_sim', reason: 'user_erasure' });
    expect(String(tombs[0].deletedBy)).toBe(String(w.ownerA1.user._id));
    expect(tombs[0].createdAtOriginal.getTime()).toBe(lead.createdAt.getTime());
    const text = JSON.stringify(tombs[0]);
    for (const secret of [
      'Zed',
      '9876599999',
      'zed@example.com',
      'private',
      'secret-campaign',
      'x.example',
    ]) {
      expect(text).not.toContain(secret);
    }
    // and an admin can erase too
    const other = await mk(w.a2);
    expect((await api('delete', `/leads/${other._id}`, w.adminA)).status).toBe(200);
  });

  it('staff cannot erase (403) and nothing changes; a second delete is 404', async () => {
    const lead = await mk(w.a1);
    expect((await api('delete', `/leads/${lead._id}`, w.staffA1)).status).toBe(403);
    expect(await Lead.countDocuments()).toBe(1);
    expect(await LeadTombstone.countDocuments()).toBe(0);
    await api('delete', `/leads/${lead._id}`, w.ownerA1);
    expect((await api('delete', `/leads/${lead._id}`, w.ownerA1)).status).toBe(404);
    expect(await LeadTombstone.countDocuments()).toBe(1);
  });

  it('erased leads disappear from lists, search and the today queue', async () => {
    const lead = await mk(w.a1, { contact: { name: 'Findable Person' } });
    await api('delete', `/leads/${lead._id}`, w.ownerA1);
    expect((await listOf(w.ownerA1, w.a1._id, '?q=findable')).body.data).toEqual([]);
    expect(
      (await api('get', `/businesses/${w.a1._id}/leads/today`, w.ownerA1)).body.awaitingReply.total,
    ).toBe(0);
  });
});

describe('awaiting filter, allowed transitions and team (slice 7 API additions)', () => {
  it('awaiting=true returns only new leads nobody has answered', async () => {
    await mk(w.a1, { contact: { name: 'Waiting' } });
    await mk(w.a1, { contact: { name: 'Answered by call' }, firstResponseAt: mins(1) });
    await mk(w.a1, { contact: { name: 'Contacted' }, status: 'contacted' });
    await mk(w.a1, { contact: { name: 'Lost unanswered' }, status: 'lost' });
    const res = await listOf(w.ownerA1, w.a1._id, '?awaiting=true');
    expect(res.status).toBe(200);
    expect(names(res)).toEqual(['Waiting']);
    expect(res.body.meta.total).toBe(1);
    expect((await listOf(w.ownerA1, w.a1._id, '?awaiting=false')).status).toBe(400);
  });

  it('awaiting stays inside the tenant and can be combined with spam=include', async () => {
    await mk(w.a1, { contact: { name: 'Mine' } });
    await mk(w.a2, { contact: { name: 'Other business' } });
    await mk(w.a1, { contact: { name: 'Spammy' }, isSpam: true });
    expect(names(await listOf(w.ownerA1, w.a1._id, '?awaiting=true'))).toEqual(['Mine']);
    expect(names(await listOf(w.ownerA1, w.a1._id, '?awaiting=true&spam=include')).sort()).toEqual([
      'Mine',
      'Spammy',
    ]);
    expect((await listOf(w.ownerA1, w.a2._id, '?awaiting=true')).status).toBe(404);
  });

  it('every lead carries allowedTransitions for THIS caller, taken from the server table', async () => {
    const lost = await mk(w.a1, { status: 'lost' });
    const fresh = await mk(w.a1, { status: 'new' });
    const won = await mk(w.a1, { status: 'won' });
    const moves = (res, id) => res.body.data.find((l) => l.id === String(id)).allowedTransitions;
    const asOwner = await listOf(w.ownerA1, w.a1._id);
    expect(moves(asOwner, lost._id)).toEqual(['contacted']);
    expect(moves(asOwner, fresh._id)).toEqual(['contacted', 'lost']);
    expect(moves(asOwner, won._id)).toEqual([]);
    const asStaff = await listOf(w.staffA1, w.a1._id);
    expect(moves(asStaff, lost._id)).toEqual([]); // staff cannot reopen
    expect(moves(asStaff, fresh._id)).toEqual(['contacted', 'lost']);
    const detail = await api('get', `/leads/${lost._id}`, w.staffA1);
    expect(detail.body.lead.allowedTransitions).toEqual([]);
    expect(
      (await api('get', `/leads/${lost._id}`, w.ownerA1)).body.lead.allowedTransitions,
    ).toEqual(['contacted']);
  });

  it('the Today queue carries them too', async () => {
    await mk(w.a1, { status: 'new' });
    const res = await api('get', `/businesses/${w.a1._id}/leads/today`, w.staffA1);
    expect(res.body.awaitingReply.data[0].allowedTransitions).toEqual(['contacted', 'lost']);
  });

  it('GET /businesses/:id/team lists active members of that business only: names and roles, nothing else', async () => {
    const res = await api('get', `/businesses/${w.a1._id}/team`, w.staffA1);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((u) => u.id).sort();
    expect(ids).toEqual([String(w.ownerA1.user._id), String(w.staffA1.user._id)].sort());
    for (const u of res.body.data) expect(Object.keys(u).sort()).toEqual(['id', 'name', 'role']);
    expect((await api('get', `/businesses/${w.a2._id}/team`, w.staffA1)).status).toBe(404);
    expect((await api('get', `/businesses/${w.a1._id}/team`, w.ownerB1)).status).toBe(404);
  });
});
