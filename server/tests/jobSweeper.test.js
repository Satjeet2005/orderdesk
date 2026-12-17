import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { Agency } from '../src/models/Agency.js';
import { Lead } from '../src/models/Lead.js';
import { Job } from '../src/models/Job.js';
import { claimNext, complete } from '../src/jobs/queue.js';
import { sweepPendingLeads, enqueueTriage, triageDedupeKey } from '../src/jobs/sweeper.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const config = { ...env, GEMINI_API_KEY: 'test-key', GEMINI_TIER: 'paid' };
const sweep = (opts = {}) => sweepPendingLeads({ now: NOW, config, ...opts });
const minutesAgo = (m) => new Date(NOW.getTime() - m * 60_000);
const agencyId = new mongoose.Types.ObjectId();
const businessId = new mongoose.Types.ObjectId();

async function lead({ ageMin, aiStatus = 'pending' }) {
  const doc = await Lead.create({
    agencyId,
    businessId,
    source: 'manual',
    contact: { name: 'Test Person', phone: '+919876543210' },
    ai: { status: aiStatus },
  });
  await Lead.collection.updateOne({ _id: doc._id }, { $set: { createdAt: minutesAgo(ageMin) } });
  return doc;
}

beforeAll(async () => {
  await startDb();
  await Promise.all([Lead.init(), Job.init()]);
});
afterAll(stopDb);
beforeEach(clearDb);

describe('sweepPendingLeads', () => {
  it('queues a triage job for each pending lead older than the threshold, with ids only', async () => {
    const old = await lead({ ageMin: 10 });
    await lead({ ageMin: 1 }); // fresh: its own job is probably about to run
    const res = await sweep();
    expect(res).toEqual({ found: 1, enqueued: 1, skipped: 0 });
    const jobs = await Job.find().lean();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      type: 'triage_lead',
      status: 'queued',
      dedupeKey: triageDedupeKey(old._id),
      payload: { leadId: String(old._id), origin: 'auth' }, // a manual lead
      agencyId,
    });
    expect(JSON.stringify(jobs[0])).not.toMatch(/Test Person|9876543210/);
  });

  it('queues the job as due at the sweep clock, not the wall clock', async () => {
    await lead({ ageMin: 10 });
    await sweep();
    expect((await Job.findOne().lean()).runAt).toEqual(NOW);
  });

  it('ignores leads whose triage is done, failed or skipped', async () => {
    for (const aiStatus of ['done', 'failed', 'skipped']) await lead({ ageMin: 30, aiStatus });
    expect(await sweep()).toEqual({ found: 0, enqueued: 0, skipped: 0 });
    expect(await Job.countDocuments()).toBe(0);
  });

  it('running it again does not queue a second job for a lead that has one', async () => {
    await lead({ ageMin: 10 });
    await sweep();
    expect(await sweep()).toEqual({ found: 1, enqueued: 0, skipped: 0 });
    expect(await Job.countDocuments()).toBe(1);
  });

  it('five sweeps at once still make one job per lead', async () => {
    await Promise.all([lead({ ageMin: 10 }), lead({ ageMin: 11 }), lead({ ageMin: 12 })]);
    await Promise.all(Array.from({ length: 5 }, () => sweep()));
    expect(await Job.countDocuments()).toBe(3);
  });

  it('queues the lead again if its earlier job finished but the lead is still pending', async () => {
    await lead({ ageMin: 10 });
    await sweep();
    await complete(await claimNext({ now: NOW }), { now: NOW });
    expect(await sweep()).toEqual({ found: 1, enqueued: 1, skipped: 0 });
  });

  it('takes at most `limit` leads per sweep, oldest first', async () => {
    const oldest = await lead({ ageMin: 50 });
    await lead({ ageMin: 40 });
    await lead({ ageMin: 30 });
    expect(await sweep({ limit: 2 })).toEqual({ found: 2, enqueued: 2, skipped: 0 });
    const keys = (await Job.find().lean()).map((j) => j.dedupeKey);
    expect(keys).toContain(triageDedupeKey(oldest._id));
  });

  it('uses the partial index (no collection scan) for its query', async () => {
    for (let i = 0; i < 30; i += 1)
      await lead({ ageMin: 10 + i, aiStatus: i % 5 === 0 ? 'pending' : 'done' });
    const plan = await Lead.find({ 'ai.status': 'pending', createdAt: { $lte: minutesAgo(2) } })
      .sort({ createdAt: 1, _id: 1 })
      .limit(50)
      .explain('queryPlanner');
    const text = JSON.stringify(plan.queryPlanner.winningPlan);
    expect(text).toContain('ai_pending_sweep');
    expect(text).not.toContain('COLLSCAN');
    expect(text).not.toContain('"stage":"SORT"');
  });
});

describe('sweeper: configuration, the free-tier gate and the per-sweep cap', () => {
  it('does nothing at all without an API key', async () => {
    await lead({ ageMin: 10 });
    expect(await sweep({ config: { ...env, GEMINI_API_KEY: undefined } })).toEqual({
      found: 0,
      enqueued: 0,
      skipped: 0,
    });
    expect(await Job.countDocuments()).toBe(0);
    expect(await Lead.countDocuments({ 'ai.status': 'pending' })).toBe(1);
  });

  it('on the free tier only demo and sandbox agencies are queued; other leads become skipped', async () => {
    const free = { ...config, GEMINI_TIER: 'free' };
    const [demo, sandbox, real] = await Agency.create([
      { name: 'Demo Agency', slug: 'demo-a', isDemo: true },
      { name: 'Sandbox Agency', slug: 'sandbox-a', isSandbox: true },
      { name: 'Real Agency', slug: 'real-a' },
    ]);
    const make = async (agency) => {
      const l = await lead({ ageMin: 10 });
      await Lead.collection.updateOne({ _id: l._id }, { $set: { agencyId: agency._id } });
      return l;
    };
    const [d, s, r] = [await make(demo), await make(sandbox), await make(real)];
    expect(await sweep({ config: free })).toEqual({ found: 3, enqueued: 2, skipped: 1 });
    const keys = (await Job.find().lean()).map((j) => j.dedupeKey).sort();
    expect(keys).toEqual([triageDedupeKey(d._id), triageDedupeKey(s._id)].sort());
    expect((await Lead.findById(r._id).lean()).ai).toMatchObject({
      status: 'skipped',
      error: 'ai_not_enabled',
    });
    // the skipped lead has left the pending set: the next sweep does not look at it again
    expect((await sweep({ config: free })).found).toBe(2);
  });

  it('on the paid tier every agency is queued', async () => {
    const [real] = await Agency.create([{ name: 'Real Agency', slug: 'real-b' }]);
    const l = await lead({ ageMin: 10 });
    await Lead.collection.updateOne({ _id: l._id }, { $set: { agencyId: real._id } });
    expect(await sweep()).toMatchObject({ enqueued: 1, skipped: 0 });
  });

  it('queues at most maxEnqueue jobs per sweep and drains the rest on later sweeps', async () => {
    for (let i = 0; i < 7; i += 1) await lead({ ageMin: 10 + i });
    expect(await sweep({ maxEnqueue: 3 })).toMatchObject({ found: 7, enqueued: 3 });
    expect(await Job.countDocuments()).toBe(3);
    expect(await sweep({ maxEnqueue: 3 })).toMatchObject({ enqueued: 3 });
    expect(await sweep({ maxEnqueue: 3 })).toMatchObject({ enqueued: 1 });
    expect(await Job.countDocuments()).toBe(7);
  });

  it('marks jobs for public leads as public and for signed-in leads as auth', async () => {
    const web = await lead({ ageMin: 10 });
    await Lead.collection.updateOne({ _id: web._id }, { $set: { source: 'web_form' } });
    const manual = await lead({ ageMin: 11 });
    await sweep();
    const byLead = Object.fromEntries(
      (await Job.find().lean()).map((j) => [j.payload.leadId, j.payload.origin]),
    );
    expect(byLead[String(web._id)]).toBe('public');
    expect(byLead[String(manual._id)]).toBe('auth');
  });
});

describe('enqueueTriage', () => {
  it('is idempotent per lead', async () => {
    const id = new mongoose.Types.ObjectId();
    const results = await Promise.all(
      Array.from({ length: 4 }, () => enqueueTriage({ leadId: id, agencyId })),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
  });
});
