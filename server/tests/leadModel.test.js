import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { Lead, MAX_NOTES, MAX_TAGS, DEMO_PHONE_PATTERN } from '../src/models/Lead.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

const agencyId = new mongoose.Types.ObjectId();
const businessId = new mongoose.Types.ObjectId();
const userId = new mongoose.Types.ObjectId();
const base = () => ({
  agencyId,
  businessId,
  source: 'manual',
  contact: { name: 'Test Person', phone: '+919876543210' },
});
const build = (over = {}) => new Lead({ ...base(), ...over });
const errorsOf = async (doc) => {
  try {
    await doc.validate();
    return [];
  } catch (err) {
    return Object.keys(err.errors);
  }
};

beforeAll(async () => {
  await startDb();
  await Lead.init(); // the unique partial index must exist before tests rely on it
});
afterAll(stopDb);
beforeEach(clearDb);

describe('Lead model', () => {
  it('applies the documented defaults', async () => {
    const lead = await Lead.create(base());
    expect(lead).toMatchObject({
      status: 'new',
      version: 0,
      isSpam: false,
      firstResponseAt: null,
      nextFollowUpAt: null,
      assignedTo: null,
      duplicateOf: null,
    });
    expect(lead.ai.status).toBe('pending');
    expect(lead.contact.isDemo).toBe(false);
    expect(lead.notes).toHaveLength(0);
  });

  it('has every PRD 7.4 index plus the approved hot-first one', async () => {
    const keys = (await Lead.collection.indexes()).map((i) => JSON.stringify(i.key));
    for (const key of [
      // `_id` ends the sort-serving indexes so the stable list order needs no in-memory sort
      // (see tests/leadIndexPlans.test.js and docs/engineering-notes.md).
      { businessId: 1, status: 1, createdAt: -1, _id: -1 },
      { businessId: 1, createdAt: -1, _id: -1 },
      { agencyId: 1, createdAt: -1 },
      { businessId: 1, 'contact.phone': 1, createdAt: -1 },
      { businessId: 1, nextFollowUpAt: 1, _id: 1 },
      { businessId: 1, firstResponseAt: 1, createdAt: 1, _id: 1 },
      { businessId: 1, 'ai.score': -1, createdAt: -1, _id: -1 },
      { businessId: 1, source: 1, externalId: 1 },
      { createdAt: 1, _id: 1 }, // sweeper: partial, pending leads only
    ]) {
      expect(keys).toContain(JSON.stringify(key));
    }
    const unique = (await Lead.collection.indexes()).find(
      (i) => JSON.stringify(i.key) === JSON.stringify({ businessId: 1, source: 1, externalId: 1 }),
    );
    expect(unique).toMatchObject({
      unique: true,
      partialFilterExpression: { externalId: { $exists: true } },
    });
  });

  it('the unique key only applies when externalId is set', async () => {
    await Lead.create(base());
    await Lead.create(base()); // two leads without externalId: fine
    await Lead.create({ ...base(), externalId: 'k1' });
    await expect(Lead.create({ ...base(), externalId: 'k1' })).rejects.toMatchObject({
      code: 11000,
    });
    // same key in another business or source is a different lead
    await Lead.create({ ...base(), externalId: 'k1', businessId: new mongoose.Types.ObjectId() });
    await Lead.create({ ...base(), externalId: 'k1', source: 'csv_import' });
  });

  it.each([
    ['unknown source', { source: 'fax' }],
    ['unknown status', { status: 'maybe' }],
    ['unknown language', { language: 'fr' }],
    ['empty name', { contact: { name: '', phone: '+919876543210' } }],
    ['81 char name', { contact: { name: 'a'.repeat(81), phone: '+919876543210' } }],
    ['bad E.164 phone', { contact: { name: 'A', phone: '98765' } }],
    ['no phone, raw phone or email', { contact: { name: 'A' } }],
    ['message over 2,000', { message: 'x'.repeat(2001) }],
    ['negative won value', { wonValuePaise: -1 }],
    ['fractional won value', { wonValuePaise: 1.5 }],
    ['ai score over 100', { ai: { score: 101 } }],
    ['ai summary over 240', { ai: { summary: 'x'.repeat(241) } }],
    ['bad ai urgency', { ai: { urgency: 'lukewarm' } }],
  ])('rejects %s', async (_label, over) => {
    expect((await errorsOf(build(over))).length).toBeGreaterThan(0);
  });

  it('accepts an email-only contact, and a raw phone kept for humans', async () => {
    expect(await errorsOf(build({ contact: { name: 'A', email: 'A@Example.com' } }))).toEqual([]);
    const lead = build({ contact: { name: 'A', phoneRaw: '98x' } });
    expect(await errorsOf(lead)).toEqual([]);
    expect(build({ contact: { name: 'A', email: 'A@Example.com' } }).contact.email).toBe(
      'a@example.com',
    );
  });

  it('web_form leads need consent', async () => {
    expect(await errorsOf(build({ source: 'web_form' }))).toContain('consent.given');
    expect(
      await errorsOf(build({ source: 'web_form', consent: { given: false, textVersion: 1 } })),
    ).toContain('consent.given');
    expect(
      await errorsOf(
        build({ source: 'web_form', consent: { given: true, at: new Date(), textVersion: 1 } }),
      ),
    ).toEqual([]);
  });

  it('caps tags at 10 and notes at 200', async () => {
    expect(
      await errorsOf(build({ tags: Array.from({ length: MAX_TAGS }, (_, i) => `t${i}`) })),
    ).toEqual([]);
    expect(
      await errorsOf(build({ tags: Array.from({ length: MAX_TAGS + 1 }, (_, i) => `t${i}`) })),
    ).toContain('tags');
    const note = (i) => ({ type: 'note', text: `n${i}`, by: userId, at: new Date() });
    expect(
      await errorsOf(build({ notes: Array.from({ length: MAX_NOTES }, (_, i) => note(i)) })),
    ).toEqual([]);
    expect(
      await errorsOf(build({ notes: Array.from({ length: MAX_NOTES + 1 }, (_, i) => note(i)) })),
    ).toContain('notes');
  });

  it('rejects notes with empty text, over 1,000 characters, or an unknown type', async () => {
    const at = new Date();
    for (const bad of [
      { type: 'note', text: '', by: userId, at },
      { type: 'note', text: 'x'.repeat(1001), by: userId, at },
      { type: 'sms', text: 'hi', by: userId, at },
      { type: 'note', text: 'hi', at },
    ]) {
      expect((await errorsOf(build({ notes: [bad] }))).length).toBeGreaterThan(0);
    }
  });

  it('bounds attribution lengths', async () => {
    expect(await errorsOf(build({ attribution: { utmCampaign: 'x'.repeat(100) } }))).toEqual([]);
    expect((await errorsOf(build({ attribution: { utmCampaign: 'x'.repeat(101) } }))).length).toBe(
      1,
    );
    expect((await errorsOf(build({ attribution: { pageUrl: 'x'.repeat(501) } }))).length).toBe(1);
  });
});

describe('contact.isDemo and the fictional number block', () => {
  it('stores isDemo and accepts a demo lead only with a number from the block', async () => {
    const lead = await Lead.create({
      ...base(),
      contact: { name: 'Demo Person', phone: '+910000012345', isDemo: true },
    });
    expect(lead.toObject().contact.isDemo).toBe(true);
    expect((await Lead.findById(lead._id).lean()).contact.isDemo).toBe(true);
    expect(DEMO_PHONE_PATTERN.test('+910000012345')).toBe(true);
  });

  it('rejects a demo lead with a real-looking number', async () => {
    const errors = await errorsOf(
      build({ contact: { name: 'A', phone: '+919876543210', isDemo: true } }),
    );
    expect(errors).toContain('contact.isDemo');
  });

  it('rejects a non-demo lead with a number from the block (real leads can never be undialable by accident)', async () => {
    const errors = await errorsOf(build({ contact: { name: 'A', phone: '+910000012345' } }));
    expect(errors).toContain('contact.phone');
  });
});
