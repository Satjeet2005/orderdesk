import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import mongoose from 'mongoose';
import { Lead } from '../src/models/Lead.js';
import { SORTS } from '../src/services/leadService.js';
import { startDb, stopDb } from './helpers/db.js';

// Guards the finding from scripts/explainQueries.js: a sort no index can serve makes MongoDB read
// the whole tenant and sort it in memory. These run the REAL sorts against a small data set and
// fail on an in-memory SORT stage or a runaway number of documents examined.
const agencyId = new mongoose.Types.ObjectId();
const businessId = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();
const STATUSES = ['new', 'contacted', 'qualified', 'visit', 'negotiation', 'won', 'lost'];
const N = 700;
const T0 = Date.parse('2026-01-01T00:00:00Z');

beforeAll(async () => {
  await startDb();
  await Lead.init();
  const docs = Array.from({ length: N }, (_, i) => ({
    agencyId,
    businessId: i % 5 === 0 ? other : businessId, // a neighbour tenant mixed in
    source: 'web_form',
    status: STATUSES[i % 7],
    isSpam: i % 25 === 0,
    createdAt: new Date(T0 + (i % 60) * 60_000), // many equal timestamps: _id must break ties
    firstResponseAt: i % 3 === 0 ? new Date(T0 + i * 1000) : null,
    nextFollowUpAt: i % 4 === 0 ? new Date(T0 + i * 1000) : null,
    ai: { score: i % 90 },
    contact: { name: `Person ${i}`, phone: null },
  }));
  await Lead.collection.insertMany(docs);
});
afterAll(stopDb);

const stagesOf = (node, out = []) => {
  if (!node) return out;
  out.push(node.stage);
  stagesOf(node.inputStage, out);
  (node.inputStages ?? []).forEach((s) => stagesOf(s, out));
  return out;
};
const explain = async (filter, sort, { limit = 20, skip = 0 } = {}) => {
  let q = Lead.collection.find(filter);
  if (sort) q = q.sort(sort);
  if (skip) q = q.skip(skip);
  const e = await q.limit(limit).explain('executionStats');
  return { stages: stagesOf(e.queryPlanner.winningPlan), stats: e.executionStats };
};
const tenant = { agencyId, businessId };

describe('list and Today queries are served by an index, in order, without an in-memory sort', () => {
  const cases = [
    ['inbox, sort=hot, spam hidden', { ...tenant, isSpam: false }, SORTS.hot],
    ['inbox, sort=newest', tenant, SORTS.newest],
    ['inbox, sort=oldest_awaiting', tenant, SORTS.oldest_awaiting],
    ['inbox, one status', { ...tenant, status: 'contacted' }, SORTS.newest],
    ['board column', { ...tenant, status: 'won', isSpam: false }, SORTS.newest],
    ['awaiting filter', { ...tenant, status: 'new', firstResponseAt: null }, SORTS.newest],
    [
      'today: awaiting first reply (oldest first)',
      { ...tenant, status: 'new', isSpam: false, firstResponseAt: null },
      { createdAt: 1, _id: 1 },
    ],
    [
      'today: follow-ups due (soonest first)',
      {
        ...tenant,
        nextFollowUpAt: { $ne: null, $lte: new Date(T0 + 1e9) },
        status: { $nin: ['won', 'lost'] },
      },
      { nextFollowUpAt: 1, _id: 1 },
    ],
  ];
  for (const [name, filter, sort] of cases) {
    it(name, async () => {
      const { stages, stats } = await explain(filter, sort);
      expect(stages).not.toContain('COLLSCAN');
      expect(stages, 'an in-memory sort reads the whole tenant').not.toContain('SORT');
      expect(stages).toContain('IXSCAN');
      // Generous: the limit is 20; a missing index examines hundreds.
      expect(stats.totalDocsExamined).toBeLessThanOrEqual(120);
    });
  }

  it('a deep page still uses the index order (skip is walked, not sorted)', async () => {
    const { stages } = await explain(tenant, SORTS.newest, { skip: 100, limit: 20 });
    expect(stages).not.toContain('SORT');
  });

  it('the duplicate lookup at intake uses the phone index', async () => {
    const e = await Lead.collection
      .find({
        businessId,
        'contact.phone': '+919876543210',
        createdAt: { $gte: new Date(T0), $lte: new Date() },
      })
      .sort({ createdAt: -1 })
      .limit(1)
      .explain('executionStats');
    const stages = stagesOf(e.queryPlanner.winningPlan);
    expect(stages).toContain('IXSCAN');
    expect(stages).not.toContain('COLLSCAN');
  });
});
