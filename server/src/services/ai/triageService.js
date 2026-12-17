import { env } from '../../config/env.js';
import { Agency } from '../../models/Agency.js';
import { Business } from '../../models/Business.js';
import { Lead, MAX_ACTIVITY } from '../../models/Lead.js';
import { JobError } from '../../jobs/worker.js';
import { emitLeadTriaged } from '../../sockets/events.js';
import { logger } from '../../utils/logger.js';
import { aiAvailability } from './aiGate.js';
import { dayKey, recordTokens, reserveCall } from './budget.js';
import { leaksSecret, newBoundary, newCanary, sharesNgram, wrapUntrustedJson } from './guards.js';
import { generateJson, LlmError } from './llmService.js';
import { TRIAGE_PROMPT_VERSION, triageSystemPrompt } from './prompts.js';
import { buildTriageSchema } from './triageSchema.js';
import { buildTriageResult } from './triageResult.js';

// Triage one lead (PRD 11.2), run by the job worker. Failure codes stored in `ai.error` are short:
// budget_exhausted, invalid_output, timeout, rate_limited, unavailable, auth_failed, bad_request,
// not_configured, ai_not_enabled, lock_expired, unknown.

const MAX_OUTPUT_TOKENS = 700;
const pendingOf = (lead) => ({ _id: lead._id, agencyId: lead.agencyId, 'ai.status': 'pending' });

export async function markAi(lead, status, code, now = new Date()) {
  const res = await Lead.updateOne(pendingOf(lead), {
    $set: { 'ai.status': status, 'ai.error': code, 'ai.at': now },
  });
  return res.modifiedCount === 1;
}

/** The input the model sees: only what scoring and the summary need. No name, phone or e-mail. */
export function buildTriageInput({ lead, business, now, config = env }) {
  return {
    enquiry: lead.message ?? '',
    source: lead.source,
    campaign: lead.attribution?.utmCampaign ?? '',
    formBudgetText: lead.formAnswers?.budget ?? '',
    formTimeline: lead.formAnswers?.timeline ?? '',
    vertical: business.vertical,
    city: business.city ?? '',
    serviceAreas: business.serviceAreas ?? [],
    today: dayKey(now, config.TZ_APP),
  };
}

function toJobError(err) {
  if (!(err instanceof LlmError)) return new JobError('unknown');
  const permanent = ['bad_request', 'auth_failed', 'not_configured'].includes(err.code);
  return new JobError(err.code, {
    retryable: !permanent,
    deferMs: err.code === 'rate_limited' ? err.retryAfterMs : undefined,
  });
}

export async function runTriage(job, { now = new Date(), config = env, llm = generateJson } = {}) {
  const lead = await Lead.findOne({ _id: job.payload?.leadId, agencyId: job.agencyId }).lean();
  if (!lead || lead.ai?.status !== 'pending') return; // erased, or already handled: nothing to do
  const [business, agency] = await Promise.all([
    Business.findOne({ _id: lead.businessId, agencyId: lead.agencyId }).lean(),
    Agency.findById(lead.agencyId).select('isSandbox isDemo').lean(),
  ]);
  if (!business || !agency) return;

  const gate = aiAvailability(agency, config);
  if (!gate.ok) {
    await markAi(lead, 'skipped', gate.code, now);
    return;
  }

  const origin = job.payload?.origin === 'auth' ? 'auth' : 'public';
  const { zod, jsonSchema, verticalKeys } = buildTriageSchema(business.vertical);

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const reservation = await reserveCall(
      { agencyId: lead.agencyId, isSandbox: agency.isSandbox, origin },
      { now, config },
    );
    if (!reservation.ok) {
      if (reservation.reason === 'too_soon') {
        throw new JobError('too_soon', { deferMs: reservation.retryAfterMs });
      }
      await markAi(lead, 'failed', 'budget_exhausted', now);
      return;
    }

    const boundary = newBoundary();
    const canary = newCanary();
    const system = triageSystemPrompt({ canary, boundary });
    const parts = [
      wrapUntrustedJson('lead_input', buildTriageInput({ lead, business, now, config }), boundary),
    ];

    let result;
    try {
      result = await llm(
        { system, parts, schema: jsonSchema, maxOutputTokens: MAX_OUTPUT_TOKENS },
        config,
      );
    } catch (err) {
      if (err instanceof LlmError && ['invalid_json', 'empty_output'].includes(err.code)) {
        if (attempt === 2) {
          await markAi(lead, 'failed', 'invalid_output', now);
          return;
        }
        continue;
      }
      throw toJobError(err);
    }
    await recordTokens({
      agencyId: lead.agencyId,
      day: reservation.day,
      globalDay: reservation.globalDay,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    });

    // The model repeated our secret or our instructions: it was talked into it. No retry.
    if (leaksSecret(result.json, [canary, boundary]) || sharesNgram(result.json, system, 6)) {
      await markAi(lead, 'failed', 'invalid_output', now);
      return;
    }
    const parsed = zod.safeParse(result.json);
    if (!parsed.success) {
      if (attempt === 2) {
        await markAi(lead, 'failed', 'invalid_output', now);
        return;
      }
      continue;
    }

    const r = buildTriageResult({ out: parsed.data, verticalKeys, lead, business });
    const set = {
      language: r.language,
      'ai.status': 'done',
      'ai.extracted': r.extracted,
      'ai.evidence': r.evidence,
      'ai.timelineSource': r.timelineSource ?? undefined,
      'ai.urgency': r.urgency,
      'ai.score': r.score,
      'ai.reasons': r.reasons,
      'ai.summary': r.summary ?? undefined,
      'ai.isSpam': r.isSpam,
      'ai.spamReason': r.spamReason ?? undefined,
      'ai.model': result.model,
      'ai.promptVersion': TRIAGE_PROMPT_VERSION,
      'ai.at': now,
    };
    for (const k of Object.keys(set)) if (set[k] === undefined) delete set[k];
    const update = { $set: set, $unset: { 'ai.error': '' } };
    if (r.isSpam && !lead.isSpam) {
      update.$set.isSpam = true;
      update.$set.spamReason = 'ai';
      update.$push = {
        activity: { $each: [{ type: 'spam_flagged', at: now, by: null }], $slice: -MAX_ACTIVITY },
      };
    }
    // Only a lead that is still waiting is written: a second run or a Re-run cannot be overwritten.
    const res = await Lead.updateOne({ ...pendingOf(lead), businessId: lead.businessId }, update);
    if (res.modifiedCount !== 1) {
      logger.info({ leadId: String(lead._id) }, 'Triage result not stored');
    } else {
      emitLeadTriaged({
        _id: lead._id,
        agencyId: lead.agencyId,
        businessId: lead.businessId,
        language: r.language,
        ai: { urgency: r.urgency, score: r.score },
      });
    }
    return;
  }
}

/** Called once when the job has failed for good: the lead must not stay "pending". */
export async function onTriageGiveUp(job, code) {
  const lead = await Lead.findOne({ _id: job.payload?.leadId, agencyId: job.agencyId })
    .select('_id agencyId')
    .lean();
  if (lead) await markAi(lead, 'failed', code);
}

export const triageHandler = { run: (job) => runTriage(job), onGiveUp: onTriageGiveUp };
