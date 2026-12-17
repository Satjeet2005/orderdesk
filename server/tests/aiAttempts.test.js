import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { AiUsage } from '../src/models/AiUsage.js';
import { Job } from '../src/models/Job.js';
import { Lead } from '../src/models/Lead.js';
import { Reply } from '../src/models/Reply.js';
import { createWorker } from '../src/jobs/worker.js';
import { runTriage, onTriageGiveUp } from '../src/services/ai/triageService.js';
import { createReply } from '../src/services/replyService.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createUserWithRole } from './helpers/auth.js';
import { aiConfig, aiFixture, fakeLlm, llmError, replyOutput, triageOutput } from './helpers/ai.js';

// Every model call is counted, whatever caused it: a first try, an in-call retry or a job retry.
const config = aiConfig();
const used = async () => ({
  agency: (await AiUsage.findOne({ agencyId: { $ne: null } }).lean())?.calls ?? 0,
  global: (await AiUsage.findOne({ agencyId: null }).lean())?.calls ?? 0,
});

beforeAll(async () => {
  await startDb();
  await Promise.all([AiUsage.init(), Job.init(), Lead.init(), Reply.init()]);
});
afterAll(stopDb);
beforeEach(clearDb);

describe('every attempt counts against the budget', () => {
  it('triage: an unusable answer retried in the same run costs 2 calls', async () => {
    const { lead, agency } = await aiFixture();
    const llm = fakeLlm({ nope: 1 }, triageOutput());
    await runTriage(
      {
        _id: 'j',
        type: 'triage_lead',
        agencyId: agency._id,
        payload: { leadId: String(lead._id), origin: 'auth' },
        attempts: 1,
        maxAttempts: 4,
      },
      { config, llm },
    );
    expect(llm.calls).toHaveLength(2);
    expect(await used()).toEqual({ agency: 2, global: 2 });
  });

  it('triage: a job retry after a provider error costs another call each run (3 runs, 3 calls)', async () => {
    const { lead, agency } = await aiFixture();
    const llm = fakeLlm(llmError('unavailable'), llmError('unavailable'), triageOutput());
    const worker = createWorker({
      handlers: {
        triage_lead: { run: (job) => runTriage(job, { config, llm }), onGiveUp: onTriageGiveUp },
      },
      pollMs: 1000,
      now: () => new Date(clockMs),
      logger: { info() {}, warn() {}, error() {} },
    });
    let clockMs = Date.now();
    await Job.create({
      type: 'triage_lead',
      agencyId: agency._id,
      payload: { leadId: String(lead._id), origin: 'auth' },
      dedupeKey: `t:${lead._id}`,
      runAt: new Date(clockMs - 1),
    });
    for (let i = 0; i < 3; i += 1) {
      await worker.tick();
      clockMs += 10 * 60_000; // past the backoff
    }
    expect(llm.calls).toHaveLength(3);
    expect(await used()).toEqual({ agency: 3, global: 3 });
    expect((await Lead.findById(lead._id).lean()).ai.status).toBe('done');
  });

  it('reply draft: a retry after a provider error costs 2 calls; a draft that fails costs what it tried', async () => {
    const f = await aiFixture();
    const staff = (
      await createUserWithRole('business_staff', { agency: f.agency, business: f.business })
    ).user;
    const deps = (llm) => ({ config, llm, sleep: async () => {} });
    await createReply(
      staff,
      String(f.lead._id),
      { channel: 'whatsapp' },
      deps(fakeLlm(llmError('unavailable'), replyOutput())),
    );
    expect(await used()).toEqual({ agency: 2, global: 2 });
    await createReply(
      staff,
      String(f.lead._id),
      { channel: 'whatsapp' },
      deps(fakeLlm({ bad: 1 })),
    ).catch(() => {});
    expect(await used()).toEqual({ agency: 4, global: 4 });
  });
});
