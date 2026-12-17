// The ONLY file in the codebase that imports @google/genai (a test greps the source tree to prove
// it). Everything else asks for JSON and gets validated plain data or an LlmError with a short code.
//
// API choice: the Interactions API (`ai.interactions.create`). The docs (read 2026-12-17, on
// aistudio.google.com, redirected from ai.google.dev) call it "Generally Available" since June 2026
// and the recommended interface for new projects; generateContent is "legacy" but "fully supported".
// It supports system_instruction, a JSON-schema response format and `store: false`. To switch to
// generateContent, change buildRequest() and generateJson() in this file only.

import { GoogleGenAI } from '@google/genai';
import { env } from '../../config/env.js';

/** Short codes only: they end up in `ai.error` and `lastError`, never a provider message. */
export class LlmError extends Error {
  constructor(code, { retryAfterMs } = {}) {
    super(code);
    this.name = 'LlmError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export const isConfigured = (config = env) => Boolean(config.GEMINI_API_KEY);

let cachedClient = null;
let cachedKey = null;
function client(config) {
  if (!isConfigured(config)) throw new LlmError('not_configured');
  if (!cachedClient || cachedKey !== config.GEMINI_API_KEY) {
    cachedClient = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
    cachedKey = config.GEMINI_API_KEY;
  }
  return cachedClient;
}

/**
 * The exact object sent to the model. Exported so tests can assert on it: a fixed instruction, one
 * input, a JSON schema, `store: false`, and NO tools and NO previous interaction.
 */
export function buildRequest({ system, parts, schema, maxOutputTokens }, config = env) {
  return {
    model: config.GEMINI_MODEL,
    system_instruction: system,
    input: parts.join('\n\n'),
    response_format: { type: 'text', mime_type: 'application/json', schema },
    // No temperature: the changelog (2026-07-21) deprecates temperature, top_p and top_k.
    generation_config: { max_output_tokens: maxOutputTokens },
    store: false,
  };
}

// `output_text` is the SDK's convenience field; the model's words are also in its output steps.
function outputText(interaction) {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  return steps
    .filter((step) => step?.type === 'model_output')
    .flatMap((step) => step.content ?? [])
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('')
    .trim();
}

function toLlmError(err) {
  if (err instanceof LlmError) return err;
  const status = Number(err?.status ?? err?.statusCode);
  const name = String(err?.name ?? '');
  if (/timeout|abort/i.test(name) || status === 408 || status === 504)
    return new LlmError('timeout');
  if (status === 429) {
    const header = err?.headers?.get?.('retry-after');
    const secs = Number(header);
    return new LlmError('rate_limited', {
      retryAfterMs: Number.isFinite(secs) && secs > 0 ? Math.min(secs, 300) * 1000 : undefined,
    });
  }
  if (status === 401 || status === 403) return new LlmError('auth_failed');
  if (status === 400 || status === 404) return new LlmError('bad_request');
  if (status >= 500) return new LlmError('unavailable');
  if (/connection|fetch|network/i.test(name)) return new LlmError('unavailable');
  return new LlmError('unknown');
}

/**
 * Asks the model for JSON matching `schema` (a JSON Schema object; the caller still validates the
 * result with Zod, because the server does not enforce lengths).
 * @returns {{ json: unknown, model: string, inputTokens: number, outputTokens: number }}
 * @throws {LlmError} not_configured | timeout | rate_limited | unavailable | auth_failed |
 *   bad_request | empty_output | invalid_json | unknown
 */
export async function generateJson(
  { system, parts, schema, maxOutputTokens = 800, timeoutMs, inspect },
  config = env,
) {
  const ai = client(config);
  const request = buildRequest({ system, parts, schema, maxOutputTokens }, config);
  let interaction;
  try {
    interaction = await ai.interactions.create(request, {
      timeout_ms: timeoutMs ?? config.GEMINI_TIMEOUT_MS,
      retries: { strategy: 'none' }, // retries are ours: each call must pass the budget first
    });
  } catch (err) {
    inspect?.({ error: err }); // for the smoke script only: it shows the raw error text
    throw toLlmError(err);
  }
  inspect?.({ interaction });
  const text = outputText(interaction);
  if (!text) throw new LlmError('empty_output');
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new LlmError('invalid_json');
  }
  return {
    json,
    model: config.GEMINI_MODEL,
    inputTokens: Number(interaction?.usage?.total_input_tokens) || 0,
    outputTokens: Number(interaction?.usage?.total_output_tokens) || 0,
  };
}
