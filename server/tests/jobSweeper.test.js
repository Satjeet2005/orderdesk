import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { Lead } from '../src/models/Lead.js';
import { Job } from '../src/models/Job.js';
import { claimNext, complete } from '../src/jobs/queue.js';
import { sweepPendingLeads, enqueueTriage, triageDedupeKey } from '../src/jobs/sweeper.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

const NOW = new Date('2026-12-17T10:00:00.000Z');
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
    const res = await sweepPendingLeads({ now: NOW });
    expect(res).toEqual({ found: 1, enqueued: 1 });
    const jobs = await Job.find().lean();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      type: 'triage_lead',
      status: 'queued',
      dedupeKey: triageDedupeKey(old._id),
      payload: { leadId: String(old._id) },
      agencyId,
    });
    expect(JSON.stringify(jobs[0])).not.toMatch(/Test Person|9876543210/);
  });

  it('ignores leads whose triage is done, failed or skipped', async () => {
    for (const aiStatus of ['done', 'failed', 'skipped']) await lead({ ageMin: 30, aiStatus });
    expect(await sweepPendingLeads({ now: NOW })).toEqual({ found: 0, enqueued: 0 });
    expect(await Job.countDocuments()).toBe(0);
  });

  it('running it again does not queue a second job for a lead that has one', async () => {
    await lead({ ageMin: 10 });
    await sweepPendingLeads({ now: NOW });
    expect(await sweepPendingLeads({ now: NOW })).toEqual({ found: 1, enqueued: 0 });
    expect(await Job.countDocuments()).toBe(1);
  });

  it('five sweeps at once still make one job per lead', async () => {
    await Promise.all([lead({ ageMin: 10 }), lead({ ageMin: 11 }), lead({ ageMin: 12 })]);
    await Promise.all(Array.from({ length: 5 }, () => sweepPendingLeads({ now: NOW })));
    expect(await Job.countDocuments()).toBe(3);
  });

  it('queues the lead again if its earlier job finished but the lead is still pending', async () => {
    await lead({ ageMin: 10 });
    await sweepPendingLeads({ now: NOW });
    await complete(await claimNext({ now: NOW }), { now: NOW });
    expect(await sweepPendingLeads({ now: NOW })).toEqual({ found: 1, enqueued: 1 });
  });

  it('takes at most `limit` leads per sweep, oldest first', async () => {
    const oldest = await lead({ ageMin: 50 });
    await lead({ ageMin: 40 });
    await lead({ ageMin: 30 });
    expect(await sweepPendingLeads({ now: NOW, limit: 2 })).toEqual({ found: 2, enqueued: 2 });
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

describe('enqueueTriage', () => {
  it('is idempotent per lead', async () => {
    const id = new mongoose.Types.ObjectId();
    const results = await Promise.all(
      Array.from({ length: 4 }, () => enqueueTriage({ leadId: id, agencyId })),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
  });
});
