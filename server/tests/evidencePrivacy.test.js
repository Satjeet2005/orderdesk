import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { Lead } from '../src/models/Lead.js';
import { LeadTombstone } from '../src/models/LeadTombstone.js';
import { runTriage } from '../src/services/ai/triageService.js';
import { setRealtime } from '../src/sockets/events.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createUserWithRole } from './helpers/auth.js';
import { aiConfig, aiFixture, fakeLlm, jobFor, triageOutput } from './helpers/ai.js';

// The quotes the AI card shows (ai.evidence, ai.timelineSource) are the visitor's own words. They
// are for the lead detail only: never in a list, never in an event, and gone when the lead is erased.
const WORD = 'EVIDENCEWORD';
const MESSAGE = `${WORD} 2BHK chahiye Sector 70 ke paas, budget 60 lakh tak, agle mahine shift hona hai`;
const app = createApp();

let sent;
beforeAll(async () => {
  await startDb();
  await Lead.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  sent = [];
  setRealtime({ emitTo: (rooms, event, payload) => sent.push({ rooms, event, payload }) });
});
afterEach(() => setRealtime(null));

async function triaged() {
  const { lead, agency, business } = await aiFixture({ lead: { message: MESSAGE } });
  const owner = await createUserWithRole('business_owner', { agency, business });
  await runTriage(jobFor(lead), {
    config: aiConfig(),
    llm: fakeLlm(
      triageOutput({
        evidence: {
          intent: WORD,
          timeline: 'agle mahine',
          budget: '60 lakh tak',
          location: 'Sector 70',
          requirement: '2BHK',
        },
      }),
    ),
  });
  return { lead, business, owner, auth: { Authorization: owner.authHeader } };
}

// every document of every collection, as one string
async function everything() {
  const db = mongoose.connection.db;
  const out = [];
  for (const { name } of await db.listCollections().toArray()) {
    out.push(...(await db.collection(name).find({}).toArray()).map((d) => JSON.stringify(d)));
  }
  return out.join('\n');
}

describe('ai.evidence and ai.timelineSource', () => {
  it('are stored, and returned by the lead detail only', async () => {
    const { lead, business, auth } = await triaged();
    const stored = await Lead.findById(lead._id).lean();
    expect(stored.ai.evidence.intent).toBe(WORD);
    expect(stored.ai.timelineSource).toBe('rules');

    const detail = await request(app).get(`/api/v1/leads/${lead._id}`).set(auth);
    expect(detail.body.lead.ai.evidence.intent).toBe(WORD);
    expect(detail.body.lead.ai.timelineSource).toBe('rules');

    const list = await request(app).get(`/api/v1/businesses/${business._id}/leads`).set(auth);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    // (the message preview legitimately holds the words; what must be absent is the evidence itself)
    const wire = JSON.stringify(list.body);
    expect(wire).not.toContain('evidence');
    expect(wire).not.toContain('timelineSource');
    expect(Object.keys(list.body.data[0].ai).sort()).toEqual([
      'model',
      'score',
      'status',
      'summary',
      'urgency',
    ]);

    const today = await request(app)
      .get(`/api/v1/businesses/${business._id}/leads/today`)
      .set(auth);
    expect(JSON.stringify(today.body)).not.toMatch(/evidence|timelineSource/);
  });

  it('never appear in a socket payload (and the payload keys stay exactly the allowed ones)', async () => {
    await triaged();
    const events = sent.filter((s) => s.event === 'lead:triaged');
    expect(events).toHaveLength(1);
    expect(Object.keys(events[0].payload).sort()).toEqual([
      'businessId',
      'language',
      'leadId',
      'score',
      'urgency',
    ]);
    expect(JSON.stringify(sent)).not.toMatch(/evidence|timelineSource|EVIDENCEWORD|agle mahine/);
  });

  it('erasing the lead leaves no trace of them: not in the lead, the tombstone, replies or any collection', async () => {
    const { lead, auth } = await triaged();
    expect(await everything()).toContain(WORD);
    const res = await request(app).delete(`/api/v1/leads/${lead._id}`).set(auth);
    expect(res.status).toBe(200);

    expect(await Lead.countDocuments()).toBe(0);
    const tombs = await LeadTombstone.find().lean();
    expect(tombs).toHaveLength(1);
    expect(Object.keys(tombs[0]).sort()).toEqual(
      [
        '_id',
        '__v',
        'agencyId',
        'businessId',
        'createdAtOriginal',
        'deletedAt',
        'deletedBy',
        'reason',
        'source',
      ].sort(),
    );
    const left = await everything();
    expect(left).not.toContain(WORD);
    expect(left).not.toContain('agle mahine');
    expect(left).not.toContain('timelineSource');
    expect(left).not.toMatch(/"evidence"/);
  });
});
