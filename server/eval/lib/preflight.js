import { plannedCalls } from './cases.js';

export const EVAL_MODEL = 'gemini-3.5-flash-lite';
/** A case may make one second call when its first answer is unusable; this caps all of them together. */
export const EXTRA_CALL_ALLOWANCE = 18;

/**
 * Decides, before any call, whether the run may start, and says what it would cost.
 * Pure: the CLI prints `lines` and refuses when `ok` is false.
 */
export function planRun({ config, cases, usedToday = 0, confirmed = false }) {
  const planned = plannedCalls(cases);
  const maxCalls = planned + EXTRA_CALL_ALLOWANCE;
  const cap = config.AI_DAILY_CALLS_GLOBAL;
  const reserve = config.AI_DEMO_RESERVE;
  const available = cap - reserve - usedToday;
  const interval = config.AI_MIN_INTERVAL_MS;
  const minutes = Math.ceil((planned * interval) / 60_000);
  const lines = [
    `Eval plan: ${planned} model calls (${cases.triage.cases.length} triage, ${cases.reply.cases.length} reply drafts, ${cases.hostile.cases.length} hostile), model ${config.GEMINI_MODEL}.`,
    `Hard cap: ${maxCalls} calls (a case may make one second call when the first answer is unusable; nothing else is retried).`,
    `Spacing: ${interval} ms between calls, about ${minutes} minutes for ${planned} calls.`,
    `Daily budget: global cap ${cap} (from AI_DAILY_CALLS_GLOBAL), demo reserve ${reserve}, already used today (you declared) ${usedToday}.`,
    `Budget impact: uses ${planned} calls, at most ${maxCalls}; after the run at least ${Math.max(0, available - maxCalls)} calls remain above the reserve.`,
    'This tool cannot see calls the deployed server has made today. Pass --used-today N with the real number.',
    'It stops at the first HTTP 429 and writes what it has, labelled as partial.',
  ];
  const refuse = (reason) => ({ ok: false, reason, lines, planned, maxCalls });
  if (config.GEMINI_MODEL !== EVAL_MODEL) {
    return refuse(
      `The eval runs only on ${EVAL_MODEL}; the server is configured with ${config.GEMINI_MODEL}.`,
    );
  }
  if (!config.GEMINI_API_KEY)
    return refuse('GEMINI_API_KEY is not set, so there is nothing to call.');
  if (!Number.isInteger(usedToday) || usedToday < 0)
    return refuse('--used-today must be a whole number, 0 or more.');
  if (maxCalls > available) {
    return refuse(
      `Not enough of today's global budget: up to ${maxCalls} calls are needed, ${Math.max(0, available)} are available (cap ${cap}, reserve ${reserve}, used ${usedToday}).`,
    );
  }
  if (!confirmed)
    return refuse(
      'Refusing to run: this makes real Gemini calls. Run again with --yes to confirm.',
    );
  return { ok: true, lines, planned, maxCalls };
}
