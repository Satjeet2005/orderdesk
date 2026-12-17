import { z } from 'zod';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { recordTokens, reserveCall } from './budget.js';
import {
  guardReplyText,
  leaksSecret,
  newBoundary,
  newCanary,
  quoteInMessage,
  sanitiseUntrusted,
  scriptMatchesLanguage,
  sharesNgram,
  wrapUntrustedJson,
} from './guards.js';
import { generateJson, LlmError } from './llmService.js';
import { REPLY_PROMPT_VERSION, replySystemPrompt } from './prompts.js';

// Draft one reply (PRD 11.3). The model only proposes text for a human to read and send. Everything
// it returns is treated as untrusted: leak-checked, stripped of links and numbers we did not give it,
// checked for the right script. At most two model calls per draft, whatever the reason for the second.

const LANGS = ['en', 'hi', 'hinglish', 'pa', 'other'];
const MAX_OUTPUT_TOKENS = 600;
const MAX_ATTEMPTS = 2;
const MAX_WAIT_MS = 5000; // how long a person's click may wait for the minimum interval
const TEXT_MAX = { whatsapp: 600, email: 1000 };
const RETRYABLE = new Set(['timeout', 'unavailable', 'invalid_json', 'empty_output']);

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const firstName = (name) =>
  String(name ?? '')
    .trim()
    .split(/\s+/)[0]
    ?.slice(0, 30) ?? '';

export function buildReplySchema(channel) {
  const zod = z.strictObject({
    text: z.string().min(1).max(TEXT_MAX[channel]),
    language: z.enum(LANGS),
    usedFacts: z.array(z.string().max(200)).max(5),
  });
  const jsonSchema = z.toJSONSchema(zod);
  delete jsonSchema.$schema;
  return { zod, jsonSchema };
}

/** What the model sees: the enquiry, the extracted fields, the business facts, a first name. */
export function buildReplyInput({ lead, business, channel, instruction, staffName }) {
  const x = lead.ai?.status === 'done' ? (lead.ai.extracted ?? {}) : {};
  return {
    enquiry: lead.message ?? '',
    language: lead.language ?? 'en',
    channel,
    firstName: firstName(lead.contact?.name),
    extracted: {
      intent: x.intent ?? '',
      timeline: x.timeline ?? '',
      locations: x.locations ?? [],
      requirement: x.requirement ?? '',
    },
    business: {
      name: business.name,
      tone: business.tone ?? 'friendly',
      city: business.city ?? '',
      knowledge: business.knowledge ?? '',
      website: business.website ?? '',
      displayNumber: business.whatsappDisplayNumber ?? '',
    },
    staffFirstName: firstName(staffName),
    staffInstruction: instruction ?? '',
  };
}

const fail = (code) => new AppError('AI_FAILED', `The AI draft could not be made (${code})`);

function llmFailure(err) {
  if (!(err instanceof LlmError)) return fail('unknown');
  if (err.code === 'not_configured') {
    return new AppError('AI_NOT_CONFIGURED', 'AI drafting is not configured');
  }
  if (err.code === 'rate_limited') {
    return new AppError('AI_BUSY', 'The AI service is busy right now, try again in a moment');
  }
  return fail(err.code);
}

/**
 * @returns {{ text, flags, language, model, promptVersion }}
 * @throws AppError AI_BUDGET_EXHAUSTED | AI_BUSY | AI_FAILED | AI_NOT_CONFIGURED
 */
export async function generateReplyDraft(
  { lead, business, agency, channel, instruction, staffName },
  { config = env, llm = generateJson, clock = () => new Date(), sleep = defaultSleep } = {},
) {
  const { zod, jsonSchema } = buildReplySchema(channel);
  const language = lead.language ?? 'en';

  // A signed-in person asked, so this may use the calls kept in reserve (origin 'auth').
  async function reserve() {
    const ask = () =>
      reserveCall(
        { agencyId: lead.agencyId, isSandbox: agency.isSandbox, origin: 'auth' },
        { now: clock(), config },
      );
    let r = await ask();
    if (!r.ok && r.reason === 'too_soon' && r.retryAfterMs <= MAX_WAIT_MS) {
      await sleep(r.retryAfterMs);
      r = await ask();
    }
    if (r.ok) return r;
    if (r.reason === 'too_soon') {
      throw new AppError('AI_BUSY', 'The AI service is busy right now, try again in a moment');
    }
    throw new AppError('AI_BUDGET_EXHAUSTED', 'The AI calls for today have been used up');
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const last = attempt === MAX_ATTEMPTS;
    const reservation = await reserve();
    const boundary = newBoundary();
    const canary = newCanary();
    const system = replySystemPrompt({ canary, boundary });
    const parts = [
      wrapUntrustedJson(
        'reply_input',
        buildReplyInput({ lead, business, channel, instruction, staffName }),
        boundary,
      ),
    ];

    let result;
    try {
      result = await llm(
        { system, parts, schema: jsonSchema, maxOutputTokens: MAX_OUTPUT_TOKENS },
        config,
      );
    } catch (err) {
      if (err instanceof LlmError && RETRYABLE.has(err.code) && !last) continue;
      throw llmFailure(err);
    }
    await recordTokens({
      agencyId: lead.agencyId,
      day: reservation.day,
      globalDay: reservation.globalDay,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    });

    // It repeated our secret or our instructions: it was talked into it. Never retried.
    if (leaksSecret(result.json, [canary, boundary]) || sharesNgram(result.json, system, 6)) {
      throw fail('invalid_output');
    }
    const parsed = zod.safeParse(result.json);
    if (!parsed.success) {
      if (last) throw fail('invalid_output');
      continue;
    }

    const stripped = sanitiseUntrusted(parsed.data.text, { maxLength: TEXT_MAX[channel] }).replace(
      /<[^>]*>/g,
      ' ',
    );
    const guarded = guardReplyText(stripped, {
      website: business.website,
      displayPhone: business.whatsappDisplayNumber,
      businessEmail: null,
      knowledgeText: business.knowledge,
      leadMessage: lead.message,
    });
    if (!guarded.text || !scriptMatchesLanguage(guarded.text, language)) {
      if (last) throw fail('wrong_script');
      continue;
    }
    const flags = [...guarded.flags];
    // A fact the model says it used that is not in the knowledge text: shown to the human, not removed.
    if (parsed.data.usedFacts.some((f) => !quoteInMessage(f, business.knowledge ?? ''))) {
      flags.push('unsupported_fact');
    }
    return {
      text: guarded.text,
      flags,
      language,
      model: result.model,
      promptVersion: REPLY_PROMPT_VERSION,
    };
  }
  throw fail('unknown'); // unreachable: the last attempt returns or throws
}
