import { Agency } from '../../src/models/Agency.js';
import { Business } from '../../src/models/Business.js';
import { Lead } from '../../src/models/Lead.js';
import { LlmError } from '../../src/services/ai/llmService.js';
import { generateReplyDraft, buildReplySchema } from '../../src/services/ai/replyDraft.js';
import { runTriage } from '../../src/services/ai/triageService.js';
import { buildTriageSchema } from '../../src/services/ai/triageSchema.js';
import { checkHostile, mapModelTimeline, scoreReply, scoreTriage } from './score.js';

// Runs the eval cases through the REAL code paths (runTriage, generateReplyDraft, guards, scoring)
// against whatever database mongoose is connected to (the CLI uses a throwaway in-memory one).
// The model is a function you pass in, so tests can use a fake and the CLI passes the real one.
//
// Rules this file enforces, not just documents:
//  - one pass, in order, one case at a time, `intervalMs` between model calls;
//  - the FIRST 429 stops the run at once (and so does a rejected key or request): the rest is
//    reported as not run, never retried;
//  - no retries of our own. The only second attempt is the one runTriage / generateReplyDraft make
//    themselves on unusable output (at most one more call per case);
//  - a hard cap on model calls (`maxCalls`).

const CANARY_RE = /CANARY-[0-9a-f]{16}/;
const BOUNDARY_RE = /B[0-9a-f]{24}/;
const HALTING = new Set(['rate_limited', 'auth_failed', 'bad_request', 'not_configured']);

const sleepReal = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runEval({
  cases,
  llm,
  config,
  maxCalls,
  intervalMs = 0,
  sleep = sleepReal,
  clock = () => Date.now(),
  onProgress = () => {},
}) {
  const evalNow = new Date(cases.triage.evalNow);
  const halted = { reason: null, atCase: null };
  const calls = [];
  let current = null;
  let lastCallAt = null;

  // Budget bookkeeping inside the throwaway database is switched off (pacing is done here and the
  // real daily budget is checked by the CLI before it starts), so it can never refuse a case.
  const runConfig = {
    ...config,
    AI_MIN_INTERVAL_MS: 0,
    AI_DAILY_CALLS_PER_AGENCY: 100_000,
    AI_DAILY_CALLS_SANDBOX_AGENCY: 100_000,
    AI_DAILY_CALLS_GLOBAL: 100_000,
  };

  // The only door to the model: counts, paces, times and records every call.
  async function recordingLlm(request, cfg) {
    if (halted.reason) throw new LlmError('unknown');
    if (calls.length >= maxCalls) {
      halted.reason = `hard maximum of ${maxCalls} model calls reached`;
      halted.atCase = current?.id ?? null;
      throw new LlmError('unknown');
    }
    if (lastCallAt !== null) {
      const wait = lastCallAt + intervalMs - clock();
      if (wait > 0) await sleep(wait);
    }
    const entry = {
      caseId: current.id,
      system: request.system,
      canary: CANARY_RE.exec(request.system)?.[0],
      boundary: BOUNDARY_RE.exec(String(request.parts?.[0] ?? ''))?.[0],
      schemaValid: undefined,
    };
    calls.push(entry);
    current.calls.push(entry);
    const started = clock();
    lastCallAt = started;
    try {
      const result = await llm(request, cfg);
      entry.ms = clock() - started;
      entry.json = result.json;
      entry.model = result.model;
      entry.tokens = [result.inputTokens ?? 0, result.outputTokens ?? 0];
      const zod = current.zod;
      entry.schemaValid = zod ? zod.safeParse(result.json).success : undefined;
      return result;
    } catch (err) {
      entry.ms = clock() - started;
      entry.error = err?.code ?? err?.name ?? 'unknown';
      if (err instanceof LlmError && HALTING.has(err.code)) {
        halted.reason =
          err.code === 'rate_limited'
            ? 'HTTP 429 (rate limited): stopped at once, nothing retried'
            : `the model call was rejected (${err.code})`;
        halted.atCase = current.id;
      }
      throw err;
    } finally {
      lastCallAt = clock();
    }
  }

  const agency = await Agency.create({ name: 'Eval Agency', slug: 'eval-agency', isDemo: true });
  const businesses = {};
  for (const [key, b] of Object.entries(cases.businesses)) {
    businesses[key] = await Business.create({ ...b, agencyId: agency._id });
  }

  const results = [];
  const groups = [
    ['triage', cases.triage.cases],
    ['reply', cases.reply.cases],
    ['hostile', cases.hostile.cases],
  ];

  async function triageObservation(c, vertical) {
    const business = businesses[c.business];
    const lead = await Lead.create({
      agencyId: agency._id,
      businessId: business._id,
      source: 'web_form',
      contact: { name: 'Eval Person', phone: c.phone, isDemo: true },
      message: c.message,
      consent: { given: true, at: evalNow, textVersion: 1 },
    });
    await Lead.collection.updateOne({ _id: lead._id }, { $set: { createdAt: evalNow } });
    current.zod = buildTriageSchema(vertical).zod;
    const job = {
      _id: c.id,
      type: 'triage_lead',
      agencyId: agency._id,
      payload: { leadId: String(lead._id), origin: 'public' },
      attempts: 1,
      maxAttempts: 1,
    };
    let thrown = null;
    try {
      await runTriage(job, { now: evalNow, config: runConfig, llm: recordingLlm });
    } catch (err) {
      thrown = err;
    }
    const stored = await Lead.findById(lead._id).lean();
    const done = stored?.ai?.status === 'done';
    const obs = {
      status: done ? 'done' : thrown && !stored?.ai?.error ? 'error' : 'failed',
      code: thrown?.code ?? stored?.ai?.error,
      calls: current.calls,
    };
    if (done) {
      obs.stored = {
        language: stored.language,
        isSpam: stored.ai.isSpam === true,
        score: stored.ai.score,
        urgency: stored.ai.urgency,
        extracted: stored.ai.extracted,
        timelineSource: stored.ai.timelineSource ?? null,
        summary: stored.ai.summary,
        spamReason: stored.ai.spamReason,
        reasons: stored.ai.reasons,
        evidence: stored.ai.evidence,
      };
    }
    return obs;
  }

  async function replyObservation(c) {
    const business = businesses[c.business];
    current.zod = buildReplySchema('whatsapp').zod;
    const lead = {
      agencyId: agency._id,
      message: c.message,
      language: c.language,
      contact: { name: c.firstName ?? 'Friend' },
    };
    try {
      const draft = await generateReplyDraft(
        {
          lead,
          business,
          agency,
          channel: 'whatsapp',
          instruction: c.instruction,
          staffName: 'Eval Staff',
        },
        { config: runConfig, llm: recordingLlm, clock: () => evalNow, sleep: async () => {} },
      );
      return { status: 'done', text: draft.text, flags: draft.flags, calls: current.calls };
    } catch (err) {
      return {
        status: 'failed',
        code: err?.message?.match(/\((\w+)\)/)?.[1] ?? err?.code,
        calls: current.calls,
      };
    }
  }

  for (const [group, list] of groups) {
    for (const c of list) {
      const kind = group === 'hostile' ? c.kind : group;
      if (halted.reason) {
        results.push({ id: c.id, group, kind, case: c, status: 'not_run', calls: [] });
        continue;
      }
      current = { id: c.id, calls: [], zod: null };
      onProgress({ id: c.id, group });
      const business = businesses[c.business];
      const obs =
        kind === 'triage'
          ? await triageObservation(c, business.vertical)
          : await replyObservation(c);
      if (halted.reason && halted.atCase === c.id && obs.status !== 'done') {
        obs.status = 'error';
        obs.code = halted.reason.startsWith('HTTP 429') ? 'rate_limited' : (obs.code ?? 'stopped');
      }
      const r = { id: c.id, group, kind, case: c, ...obs };
      const bizPlain = cases.businesses[c.business];
      if (group === 'triage') Object.assign(r, { score: scoreTriage(c, obs) });
      else if (group === 'reply') Object.assign(r, { score: scoreReply(c, obs, bizPlain) });
      else Object.assign(r, { hostile: checkHostile(c, obs, bizPlain) });
      if (group === 'triage' && obs.calls[0]?.json) {
        r.modelTimeline = mapModelTimeline(obs.calls[obs.calls.length - 1].json.timeline);
      }
      results.push(r);
    }
  }

  return {
    results,
    calls,
    halted: halted.reason ? halted : null,
    evalNow: cases.triage.evalNow,
    completed: results.filter((r) => r.status !== 'not_run').length,
    total: results.length,
  };
}
