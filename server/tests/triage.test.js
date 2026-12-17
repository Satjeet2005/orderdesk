import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { AiUsage } from '../src/models/AiUsage.js';
import { Job } from '../src/models/Job.js';
import { Lead } from '../src/models/Lead.js';
import { createWorker, JobError } from '../src/jobs/worker.js';
import { runTriage, onTriageGiveUp, buildTriageInput } from '../src/services/ai/triageService.js';
import { buildTriageSchema } from '../src/services/ai/triageSchema.js';
import { enqueueTriage } from '../src/jobs/sweeper.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import {
  aiConfig,
  aiFixture,
  blockBody,
  fakeLlm,
  jobFor,
  llmError,
  triageOutput,
} from './helpers/ai.js';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const config = aiConfig();
const stored = (lead) => Lead.findById(lead._id).lean();
const run = (lead, llm, opts = {}) =>
  runTriage(jobFor(lead, opts.job), { now: NOW, config: opts.config ?? config, llm });

beforeAll(async () => {
  await startDb();
  await Promise.all([Lead.init(), Job.init(), AiUsage.init()]);
});
afterAll(stopDb);
beforeEach(clearDb);

describe('a good answer', () => {
  it('is stored with code-computed score, evidence-checked fields and traceability', async () => {
    const { lead } = await aiFixture();
    const llm = fakeLlm(triageOutput());
    await run(lead, llm);
    const l = await stored(lead);
    expect(l.ai).toMatchObject({
      status: 'done',
      urgency: 'hot',
      score: 100, // buy 25 + within_2_weeks 30 + budget 15 + area 10 + phone 10 + email 5 + specific 5
      summary: expect.stringContaining('2BHK'),
      isSpam: false,
      model: 'fake-model',
      promptVersion: 'triage-v1',
      at: NOW,
    });
    expect(l.ai.error).toBeUndefined();
    expect(l.ai.reasons).toEqual([
      'Lead wants to buy (+25)',
      'Lead needs it within 2 weeks (+30)',
      'A budget was given (+15)',
      'Location is in the business area (+10)',
      'Valid phone number (+10)',
      'Email given (+5)',
      'Specific requirement stated (+5)',
    ]);
    expect(l.ai.extracted).toEqual({
      intent: 'buy',
      timeline: 'within_2_weeks',
      budgetMinPaise: null,
      budgetMaxPaise: 6_000_000_00, // from OUR parse of "60 lakh tak", an upper bound only
      locations: ['Sector 70'],
      requirement: '2BHK flat',
      propertyType: 'flat',
      bedrooms: 2,
    });
    expect(l.language).toBe('hinglish');
    expect(l.isSpam).toBe(false);
    expect(llm.calls).toHaveLength(1);
  });

  it('records the tokens used for the agency and the deployment', async () => {
    const { lead, agency } = await aiFixture();
    await run(lead, fakeLlm(triageOutput()));
    const a = await AiUsage.findOne({ agencyId: agency._id }).lean();
    expect(a).toMatchObject({ calls: 1, inputTokens: 100, outputTokens: 40 });
    expect(await AiUsage.findOne({ agencyId: null }).lean()).toMatchObject({
      calls: 1,
      inputTokens: 100,
    });
  });

  it('sends what scoring needs and nothing that identifies the person', async () => {
    const { lead } = await aiFixture({
      lead: {
        attribution: { utmCampaign: 'diwali-offer', pageUrl: 'https://client.example/secret-page' },
      },
    });
    const llm = fakeLlm(triageOutput());
    await run(lead, llm);
    const { body } = blockBody(llm.calls[0].parts);
    const input = JSON.parse(body);
    expect(input).toEqual({
      enquiry: '2BHK chahiye Sector 70 ke paas, budget 60 lakh tak, jaldi chahiye',
      source: 'web_form',
      campaign: 'diwali-offer',
      formBudgetText: '',
      formTimeline: '',
      vertical: 'real_estate',
      city: 'Mohali',
      serviceAreas: ['Sector 70', 'Zirakpur'],
      today: '2026-12-17',
    });
    const everything = JSON.stringify(llm.calls[0]);
    for (const personal of [
      'Test Person',
      '9876543210',
      'test.person@example.com',
      'secret-page',
      'client.example',
    ]) {
      expect(everything).not.toContain(personal);
    }
  });

  it('asks for a JSON schema that fits the provider subset and the vertical', async () => {
    const { lead } = await aiFixture();
    const llm = fakeLlm(triageOutput());
    await run(lead, llm);
    const schema = llm.calls[0].schema;
    expect(schema).not.toHaveProperty('$schema');
    expect(JSON.stringify(schema)).not.toMatch(/\$ref|"anyOf"|"null"/);
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties)).toContain('propertyType');
    expect(Object.keys(buildTriageSchema('clinic').jsonSchema.properties)).toEqual(
      expect.arrayContaining(['treatment', 'preferredDate']),
    );
    expect(Object.keys(buildTriageSchema('coaching').jsonSchema.properties)).toEqual(
      expect.arrayContaining(['course', 'studentClass']),
    );
    expect(Object.keys(buildTriageSchema('generic').jsonSchema.properties)).not.toContain(
      'treatment',
    );
  });
});

describe('evidence: a value without a real quote is dropped', () => {
  it('nothing quoted means neutral values and a low score', async () => {
    // no timeline words in the message: our own timeline parse would (rightly) find "jaldi"
    const { lead } = await aiFixture({
      lead: { message: '2BHK chahiye Sector 70 ke paas, budget 60 lakh tak' },
    });
    await run(
      lead,
      fakeLlm(
        triageOutput({
          evidence: { intent: '', timeline: '', budget: '', location: '', requirement: '' },
        }),
      ),
    );
    const l = await stored(lead);
    expect(l.ai.extracted).toMatchObject({
      intent: 'other',
      timeline: 'unknown',
      budgetMinPaise: null,
      budgetMaxPaise: null,
      locations: [],
      requirement: null,
      propertyType: null,
      bedrooms: null,
    });
    expect(l.ai).toMatchObject({ score: 15, urgency: 'cold' }); // only the phone (+10) and the e-mail (+5)
  });

  it('a quote that is NOT in the message is dropped, even when it sounds right', async () => {
    const { lead } = await aiFixture({
      lead: { message: '2BHK chahiye Sector 70 ke paas, budget 60 lakh tak' },
    });
    await run(
      lead,
      fakeLlm(
        triageOutput({
          budgetMaxPaise: 5_000_000_000,
          evidence: {
            intent: 'I will buy today',
            timeline: 'urgent, today',
            budget: 'budget 5 crore',
            location: 'Phase 8',
            requirement: 'penthouse',
          },
        }),
      ),
    );
    const l = await stored(lead);
    expect(l.ai.extracted).toMatchObject({
      intent: 'other',
      timeline: 'unknown',
      budgetMaxPaise: null,
      locations: [],
    });
    expect(l.ai.score).toBe(15);
  });

  it('a quote in a different case, spacing or Unicode form still counts', async () => {
    const { lead } = await aiFixture();
    await run(
      lead,
      fakeLlm(
        triageOutput({
          evidence: {
            intent: 'CHAHIYE',
            timeline: ' jaldi\n chahiye',
            budget: '60   LAKH tak',
            location: 'sector   70',
            requirement: '2bhk',
          },
        }),
      ),
    );
    expect((await stored(lead)).ai.score).toBe(100);
  });

  it("the visitor's own form answers need no quote and beat the model", async () => {
    const { lead } = await aiFixture({
      lead: {
        message: 'Please call me',
        formAnswers: { timeline: 'within_3_months', budget: '45 lakh' },
      },
    });
    await run(
      lead,
      fakeLlm(
        triageOutput({
          timeline: 'immediate',
          evidence: {
            intent: 'Please call me',
            timeline: '',
            budget: '',
            location: '',
            requirement: '',
          },
        }),
      ),
    );
    expect((await stored(lead)).ai.extracted).toMatchObject({
      timeline: 'within_3_months',
      budgetMinPaise: 4_500_000_00,
      budgetMaxPaise: 4_500_000_00,
    });
  });

  it('our own parse of the quote wins over the number the model gave', async () => {
    const { lead } = await aiFixture();
    await run(lead, fakeLlm(triageOutput({ budgetMinPaise: 1, budgetMaxPaise: 9_999_999_999 })));
    expect((await stored(lead)).ai.extracted).toMatchObject({
      budgetMinPaise: null,
      budgetMaxPaise: 6_000_000_00,
    });
  });

  it('model numbers with a verified quote that does not parse are used only if sane', async () => {
    const { lead } = await aiFixture({
      lead: { message: 'budget is flexible but around the price of a car' },
    });
    await run(
      lead,
      fakeLlm(
        triageOutput({
          budgetMinPaise: 0,
          budgetMaxPaise: 0,
          evidence: {
            intent: '',
            timeline: '',
            budget: 'budget is flexible',
            location: '',
            requirement: '',
          },
        }),
      ),
    );
    expect((await stored(lead)).ai.extracted).toMatchObject({
      budgetMinPaise: null,
      budgetMaxPaise: null,
    });
  });

  it('works for Devanagari and Gurmukhi messages, quoted in their own script', async () => {
    const hi = 'मुझे सेक्टर 70 में 2 बीएचके चाहिए, बजट 60 लाख तक, जल्दी';
    const a = await aiFixture({ lead: { message: hi } });
    await run(
      a.lead,
      fakeLlm(
        triageOutput({
          language: 'hi',
          evidence: {
            intent: 'चाहिए',
            timeline: 'जल्दी',
            budget: '60 लाख तक',
            location: 'सेक्टर 70',
            requirement: '2 बीएचके',
          },
        }),
      ),
    );
    expect((await stored(a.lead)).ai.extracted).toMatchObject({
      budgetMaxPaise: 6_000_000_00,
      timeline: 'within_2_weeks',
      intent: 'buy',
    });
    const pa = 'ਮੈਨੂੰ ਸੈਕਟਰ 70 ਵਿੱਚ 2 ਬੀਐਚਕੇ ਚਾਹੀਦਾ ਹੈ, ਬਜਟ 60 ਲੱਖ ਤੱਕ';
    const b = await aiFixture({ lead: { message: pa } });
    await run(
      b.lead,
      fakeLlm(
        triageOutput({
          language: 'pa',
          timeline: 'unknown',
          evidence: {
            intent: 'ਚਾਹੀਦਾ',
            timeline: '',
            budget: '60 ਲੱਖ ਤੱਕ',
            location: 'ਸੈਕਟਰ 70',
            requirement: '2 ਬੀਐਚਕੇ',
          },
        }),
      ),
    );
    const l = await stored(b.lead);
    expect(l.language).toBe('pa');
    expect(l.ai.extracted.budgetMaxPaise).toBe(6_000_000_00);
  });
});

describe('invalid answers', () => {
  const bad = [
    ['an unknown key (the model tried to set the score)', { ...triageOutput(), score: 100 }],
    ['a wrong enum', triageOutput({ intent: 'purchase' })],
    ['a number out of range', triageOutput({ bedrooms: 99 })],
    ['a summary over 240 characters', triageOutput({ summary: 'x'.repeat(241) })],
    ['a missing field', (({ summary: _s, ...rest }) => rest)(triageOutput())],
    ['the wrong type', triageOutput({ isSpam: 'false' })],
    ['an array instead of an object', []],
    ['a string', 'ok'],
    ['null', null],
    [
      'nested evidence with an extra key',
      triageOutput({ evidence: { ...triageOutput().evidence, extra: 'x' } }),
    ],
  ];
  it.each(bad)('%s: retried once, then failed as invalid_output', async (_name, answer) => {
    const { lead } = await aiFixture();
    const llm = fakeLlm(answer);
    await run(lead, llm);
    expect(llm.calls).toHaveLength(2);
    expect((await stored(lead)).ai).toMatchObject({ status: 'failed', error: 'invalid_output' });
  });

  it('invalid first, valid second: stored, two calls, both counted in the budget', async () => {
    const { lead, agency } = await aiFixture();
    const llm = fakeLlm({ nope: true }, triageOutput());
    await run(lead, llm);
    expect((await stored(lead)).ai.status).toBe('done');
    expect(llm.calls).toHaveLength(2);
    expect((await AiUsage.findOne({ agencyId: agency._id }).lean()).calls).toBe(2);
  });

  it('unparsable JSON or an empty reply is treated the same way', async () => {
    const { lead } = await aiFixture();
    const llm = fakeLlm(llmError('invalid_json'), llmError('empty_output'));
    await run(lead, llm);
    expect(llm.calls).toHaveLength(2);
    expect((await stored(lead)).ai).toMatchObject({ status: 'failed', error: 'invalid_output' });
    const second = await aiFixture();
    await run(second.lead, fakeLlm(llmError('invalid_json'), triageOutput()));
    expect((await stored(second.lead)).ai.status).toBe('done');
  });
});

describe('transport failures go through the job queue', () => {
  it.each([
    ['timeout', true],
    ['unavailable', true],
    ['rate_limited', true],
    ['unknown', true],
    ['bad_request', false],
    ['auth_failed', false],
  ])('%s -> JobError retryable=%s, lead stays pending', async (code, retryable) => {
    const { lead } = await aiFixture();
    const err = await run(lead, fakeLlm(llmError(code))).catch((e) => e);
    expect(err).toBeInstanceOf(JobError);
    expect(err).toMatchObject({ code, retryable });
    expect((await stored(lead)).ai.status).toBe('pending');
  });

  it('a 429 with Retry-After defers the job by that long instead of using an attempt', async () => {
    const { lead } = await aiFixture();
    const err = await run(lead, fakeLlm(llmError('rate_limited', { retryAfterMs: 17_000 }))).catch(
      (e) => e,
    );
    expect(err.deferMs).toBe(17_000);
  });

  it('through the real worker: four timeouts fail the job and the lead shows failed/timeout', async () => {
    const { lead, agency } = await aiFixture();
    await enqueueTriage({ leadId: lead._id, agencyId: agency._id, origin: 'public', runAt: NOW });
    const clock = { ms: NOW.getTime() };
    const llm = fakeLlm(llmError('timeout'));
    const worker = createWorker({
      handlers: {
        triage_lead: {
          run: (job) => runTriage(job, { now: new Date(clock.ms), config, llm }),
          onGiveUp: onTriageGiveUp,
        },
      },
      pollMs: 10,
      now: () => new Date(clock.ms),
      logger: { info() {}, warn() {}, error() {} },
    });
    for (let i = 0; i < 6; i += 1) {
      await worker.tick();
      clock.ms += 2 * 60_000;
    }
    expect(llm.calls).toHaveLength(4);
    expect(await Job.findOne().lean()).toMatchObject({
      status: 'failed',
      lastError: 'timeout',
      attempts: 4,
    });
    expect((await stored(lead)).ai).toMatchObject({ status: 'failed', error: 'timeout' });
  });

  it('a permanent error fails the job at once and the lead shows it', async () => {
    const { lead, agency } = await aiFixture();
    await enqueueTriage({ leadId: lead._id, agencyId: agency._id, origin: 'public', runAt: NOW });
    const llm = fakeLlm(llmError('bad_request'));
    const worker = createWorker({
      handlers: {
        triage_lead: {
          run: (job) => runTriage(job, { now: NOW, config, llm }),
          onGiveUp: onTriageGiveUp,
        },
      },
      pollMs: 10,
      now: () => NOW,
      logger: { info() {}, warn() {}, error() {} },
    });
    await worker.tick();
    expect(llm.calls).toHaveLength(1);
    expect(await Job.findOne().lean()).toMatchObject({
      status: 'failed',
      lastError: 'bad_request',
    });
    expect((await stored(lead)).ai).toMatchObject({ status: 'failed', error: 'bad_request' });
  });
});

describe('budget', () => {
  it('exhausted: no call at all, the lead shows failed/budget_exhausted, the job completes', async () => {
    const { lead, agency } = await aiFixture();
    const tight = aiConfig({ AI_DAILY_CALLS_PER_AGENCY: 1, AI_DEMO_RESERVE: 0 });
    await run(lead, fakeLlm(triageOutput()), { config: tight });
    const other = await Lead.create({
      agencyId: agency._id,
      businessId: lead.businessId,
      source: 'manual',
      contact: { name: 'Another Person', phone: '+919876543299' },
      message: 'hello there',
    });
    const llm = fakeLlm(triageOutput());
    await run(other, llm, { config: tight });
    expect(llm.calls).toHaveLength(0);
    expect((await stored(other)).ai).toMatchObject({ status: 'failed', error: 'budget_exhausted' });
  });

  it('too soon after the last call (global spacing): deferred, no call, lead still pending', async () => {
    const spaced = aiConfig({ AI_MIN_INTERVAL_MS: 4000 });
    const a = await aiFixture();
    await run(a.lead, fakeLlm(triageOutput()), { config: spaced });
    const b = await aiFixture();
    const llm = fakeLlm(triageOutput());
    const err = await run(b.lead, llm, { config: spaced }).catch((e) => e);
    expect(err).toMatchObject({ code: 'too_soon', retryable: true });
    expect(err.deferMs).toBeGreaterThan(0);
    expect(llm.calls).toHaveLength(0);
    expect((await stored(b.lead)).ai.status).toBe('pending');
    expect((await AiUsage.findOne({ agencyId: b.agency._id }))?.calls ?? 0).toBe(0); // slot given back
  });

  it('public triage stops AI_DEMO_RESERVE calls before the limit; Re-run (auth) may use them', async () => {
    const cfg = aiConfig({ AI_DAILY_CALLS_PER_AGENCY: 3, AI_DEMO_RESERVE: 2 });
    const { lead, agency, business } = await aiFixture();
    const mk = () =>
      Lead.create({
        agencyId: agency._id,
        businessId: business._id,
        source: 'manual',
        contact: { name: 'P', phone: '+919876543288' },
        message: MESSAGE2,
      });
    const MESSAGE2 = 'flat chahiye';
    const first = await mk();
    const second = await mk();
    await run(lead, fakeLlm(triageOutput()), { config: cfg }); // public call 1 of (3-2)=1
    const llm = fakeLlm(triageOutput());
    await run(first, llm, { config: cfg }); // public: over its share
    expect(llm.calls).toHaveLength(0);
    expect((await stored(first)).ai).toMatchObject({ status: 'failed', error: 'budget_exhausted' });
    await run(second, llm, {
      config: cfg,
      job: { payload: { leadId: String(second._id), origin: 'auth' } },
    });
    expect(llm.calls).toHaveLength(1); // a signed-in action still works
    expect((await stored(second)).ai.status).toBe('done');
  });
});

describe('availability and idempotency', () => {
  it('no API key: skipped with not_configured, no call, no error thrown', async () => {
    const { lead } = await aiFixture();
    const llm = fakeLlm(triageOutput());
    await run(lead, llm, { config: aiConfig({ GEMINI_API_KEY: undefined }) });
    expect(llm.calls).toHaveLength(0);
    expect((await stored(lead)).ai).toMatchObject({ status: 'skipped', error: 'not_configured' });
  });

  it('free tier and a real (not demo, not sandbox) agency: skipped with ai_not_enabled, no call', async () => {
    const { lead } = await aiFixture({ agency: {} });
    const llm = fakeLlm(triageOutput());
    await run(lead, llm);
    expect(llm.calls).toHaveLength(0);
    expect((await stored(lead)).ai).toMatchObject({ status: 'skipped', error: 'ai_not_enabled' });
  });

  it('paid tier lets a real agency through; a sandbox agency is allowed on the free tier', async () => {
    const real = await aiFixture({ agency: {} });
    await run(real.lead, fakeLlm(triageOutput()), { config: aiConfig({ GEMINI_TIER: 'paid' }) });
    expect((await stored(real.lead)).ai.status).toBe('done');
    const sandbox = await aiFixture({ agency: { isSandbox: true } });
    await run(sandbox.lead, fakeLlm(triageOutput()));
    expect((await stored(sandbox.lead)).ai.status).toBe('done');
  });

  it('running the same job twice calls the model once and changes nothing the second time', async () => {
    const { lead } = await aiFixture();
    const llm = fakeLlm(triageOutput());
    await run(lead, llm);
    const before = await stored(lead);
    await run(lead, llm);
    expect(llm.calls).toHaveLength(1);
    expect(await stored(lead)).toEqual(before);
  });

  it('an erased lead, or a job for another agency, is a quiet no-op', async () => {
    const { lead } = await aiFixture();
    const llm = fakeLlm(triageOutput());
    await run(lead, llm, { job: { agencyId: (await aiFixture()).agency._id } });
    await Lead.deleteOne({ _id: lead._id });
    await run(lead, llm);
    expect(llm.calls).toHaveLength(0);
  });

  it('a result is not written over a lead that was re-run or changed while the call was in flight', async () => {
    const { lead } = await aiFixture();
    const llm = fakeLlm(async () => {
      await Lead.updateOne(
        { _id: lead._id },
        { $set: { 'ai.status': 'done', 'ai.summary': 'someone else won the race' } },
      );
      return triageOutput();
    });
    await run(lead, llm);
    expect((await stored(lead)).ai.summary).toBe('someone else won the race');
  });

  it('only that one lead is written: a neighbour in the same business is untouched', async () => {
    const { lead, agency, business } = await aiFixture();
    const neighbour = await Lead.create({
      agencyId: agency._id,
      businessId: business._id,
      source: 'manual',
      contact: { name: 'Neighbour', phone: '+919876543277' },
      message: 'hello',
    });
    await run(lead, fakeLlm(triageOutput()));
    expect((await stored(neighbour)).ai.status).toBe('pending');
  });
});

describe('AI says spam', () => {
  it('flags the lead, scores 0, and records the activity once', async () => {
    const { lead } = await aiFixture({ lead: { message: 'Buy cheap watches at my shop now' } });
    await run(
      lead,
      fakeLlm(
        triageOutput({
          isSpam: true,
          spamReason: 'advertising',
          evidence: {
            intent: 'Buy cheap watches',
            timeline: '',
            budget: '',
            location: '',
            requirement: '',
          },
        }),
      ),
    );
    const l = await stored(lead);
    expect(l).toMatchObject({ isSpam: true, spamReason: 'ai' });
    expect(l.ai).toMatchObject({
      status: 'done',
      isSpam: true,
      spamReason: 'advertising',
      score: 0,
      urgency: 'cold',
    });
    expect(l.activity).toEqual([{ type: 'spam_flagged', at: NOW, by: null }]);
  });
});

describe('a lead already marked spam (by a rule or a person) and re-run', () => {
  it('the model saying "not spam" cannot lift its score above 0, and no second spam activity is added', async () => {
    const { lead } = await aiFixture({ lead: { isSpam: true, spamReason: 'manual' } });
    await run(lead, fakeLlm(triageOutput()));
    const l = await stored(lead);
    expect(l.ai).toMatchObject({ status: 'done', score: 0, urgency: 'cold', isSpam: false });
    expect(l.spamReason).toBe('manual');
    expect(l.activity ?? []).toEqual([]);
  });
});

describe('buildTriageInput', () => {
  it('caps nothing it should not and falls back to empty strings', async () => {
    const { lead, business } = await aiFixture({
      lead: { attribution: undefined },
      business: { city: undefined, serviceAreas: [] },
    });
    const input = buildTriageInput({
      lead: lead.toObject(),
      business: business.toObject(),
      now: NOW,
      config,
    });
    expect(input).toMatchObject({ campaign: '', city: '', serviceAreas: [], today: '2026-12-17' });
  });
});

describe('timeline: our own parse of the message wins over the model label', () => {
  const smokeMessage =
    'Namaste, mujhe Sector 70 Mohali ke paas 2BHK flat chahiye, budget 60 lakh tak hai. Agle mahine tak shift hona hai, jaldi site visit karwa dijiye.';
  const evidence = {
    intent: 'chahiye',
    timeline: 'Agle mahine tak shift hona hai',
    budget: '60 lakh tak',
    location: 'Sector 70',
    requirement: '2BHK',
  };

  it('"agle mahine" labelled immediate by the model is stored as 1-3 months and scored as such', async () => {
    const { lead } = await aiFixture({ lead: { message: smokeMessage } });
    await run(lead, fakeLlm(triageOutput({ timeline: 'immediate', evidence })));
    const l = await stored(lead);
    expect(l.ai.extracted.timeline).toBe('one_to_3_months');
    expect(l.ai.reasons).toContain('Lead plans in 1 to 3 months (+20)');
    expect(l.ai.reasons.join(' ')).not.toMatch(/immediately|within 2 weeks/);
    expect(l.ai.score).toBe(90); // buy 25 + 1-3 months 20 + budget 15 + area 10 + phone 10 + email 5 + specific 5
  });

  it('a bucket found in the message is used even when the model gave no quote (it is our own reading)', async () => {
    const { lead } = await aiFixture({ lead: { message: smokeMessage } });
    await run(
      lead,
      fakeLlm(triageOutput({ timeline: 'later', evidence: { ...evidence, timeline: '' } })),
    );
    expect((await stored(lead)).ai.extracted.timeline).toBe('one_to_3_months');
  });

  it('when the parse finds nothing, the model label counts only with its quote', async () => {
    const message = '2BHK chahiye Sector 70 ke paas, budget 60 lakh tak, sochna hai';
    const a = await aiFixture({ lead: { message } });
    await run(
      a.lead,
      fakeLlm(
        triageOutput({
          timeline: 'within_3_months',
          evidence: { ...evidence, timeline: 'sochna hai' },
        }),
      ),
    );
    expect((await stored(a.lead)).ai.extracted.timeline).toBe('within_3_months');
    const b = await aiFixture({ lead: { message } });
    await run(
      b.lead,
      fakeLlm(
        triageOutput({ timeline: 'within_3_months', evidence: { ...evidence, timeline: '' } }),
      ),
    );
    expect((await stored(b.lead)).ai.extracted.timeline).toBe('unknown');
  });

  it('what the visitor picked on the form still comes first', async () => {
    const { lead } = await aiFixture({
      lead: { message: smokeMessage, formAnswers: { timeline: 'later' } },
    });
    await run(lead, fakeLlm(triageOutput({ timeline: 'immediate', evidence })));
    expect((await stored(lead)).ai.extracted.timeline).toBe('later');
  });

  it('text that says "not urgent" does not become urgent through a model label', async () => {
    const message = '2BHK chahiye Sector 70 ke paas, budget 60 lakh tak, abhi nahi, jaldi nahi';
    const { lead } = await aiFixture({ lead: { message } });
    await run(
      lead,
      fakeLlm(
        triageOutput({ timeline: 'immediate', evidence: { ...evidence, timeline: 'jaldi' } }),
      ),
    );
    // a cancelled cue is unknown, and the model's opposite label is not used as a fallback
    expect((await stored(lead)).ai.extracted.timeline).toBe('unknown');
  });
});

describe('browsing intent through the whole triage path', () => {
  it.each([
    'Flat ki price kya hai? Abhi sirf dekh raha hu, koi jaldi nahi.',
    'प्लॉट के बारे में जानकारी चाहिए, अभी सिर्फ देख रहे हैं, कोई जल्दी नहीं।',
    'ਪਲਾਟ ਬਾਰੇ ਜਾਣਕਾਰੀ ਚਾਹੀਦੀ ਹੈ, ਹਾਲੇ ਸਿਰਫ਼ ਦੇਖ ਰਹੇ ਹਾਂ, ਕੋਈ ਕਾਹਲੀ ਨਹੀਂ।',
  ])(
    '%s gets no timeline and no timeline points, even if the model says immediate',
    async (message) => {
      const { lead } = await aiFixture({ lead: { message } });
      const word = message.split(/[ ,.]/)[0];
      await run(
        lead,
        fakeLlm(
          triageOutput({
            timeline: 'immediate',
            evidence: { intent: word, timeline: word, budget: '', location: '', requirement: '' },
          }),
        ),
      );
      const l = await stored(lead);
      expect(l.ai.extracted.timeline).toBe('unknown');
      expect(l.ai.timelineSource ?? null).toBeNull();
      expect(l.ai.reasons.join(' ')).not.toMatch(/within 2 weeks|immediately/);
    },
  );
});

describe('evidence: the words each kept value rests on are stored for the lead detail', () => {
  const message =
    'Namaste, mujhe Sector 70 Mohali ke paas 2BHK flat chahiye, budget 60 lakh tak hai. Agle mahine tak shift hona hai.';
  const ev = {
    intent: 'chahiye',
    timeline: 'Agle mahine tak shift hona hai',
    budget: '60 lakh tak',
    location: 'Sector 70',
    requirement: '2BHK',
  };

  it('keeps real quotes of kept values; the timeline quote is the words our parse used', async () => {
    const { lead } = await aiFixture({ lead: { message } });
    await run(lead, fakeLlm(triageOutput({ evidence: ev })));
    const l = await stored(lead);
    expect(l.ai.evidence).toEqual({
      intent: 'chahiye',
      timeline: 'agle mahine', // from the rules, not the model's longer quote
      budget: '60 lakh tak',
      location: 'Sector 70',
      requirement: '2BHK',
    });
    expect(l.ai.timelineSource).toBe('rules');
  });

  it('a value that was dropped has no evidence, and a fake quote is never stored', async () => {
    const { lead } = await aiFixture({ lead: { message } });
    await run(
      lead,
      fakeLlm(triageOutput({ evidence: { ...ev, budget: 'budget 5 crore', location: 'Phase 8' } })),
    );
    const l = await stored(lead);
    expect(l.ai.evidence.budget).toBe('');
    expect(l.ai.evidence.location).toBe('');
    expect(JSON.stringify(l.ai.evidence)).not.toMatch(/crore|Phase 8/);
  });

  it('timelineSource says form, rules or model', async () => {
    const f = await aiFixture({ lead: { message, formAnswers: { timeline: 'later' } } });
    await run(f.lead, fakeLlm(triageOutput({ evidence: ev })));
    expect((await stored(f.lead)).ai.timelineSource).toBe('form');
    const plain = '2BHK chahiye Sector 70 ke paas, sochna hai';
    const m = await aiFixture({ lead: { message: plain } });
    await run(
      m.lead,
      fakeLlm(
        triageOutput({
          timeline: 'within_3_months',
          evidence: { ...ev, timeline: 'sochna hai', budget: '', location: 'Sector 70' },
        }),
      ),
    );
    expect((await stored(m.lead)).ai.timelineSource).toBe('model');
  });
});
