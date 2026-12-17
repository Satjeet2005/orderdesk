import { describe, it, expect, vi, beforeEach } from 'vitest';

// The SDK is replaced, so nothing here can reach the network. What is checked is the request this
// code builds and how it turns replies and failures into plain data and short error codes.
const sdk = vi.hoisted(() => ({ create: vi.fn(), ctor: [] }));
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    constructor(options) {
      sdk.ctor.push(options);
      this.interactions = { create: sdk.create };
    }
  },
}));

import { env } from '../src/config/env.js';
import {
  buildRequest,
  generateJson,
  isConfigured,
  LlmError,
} from '../src/services/ai/llmService.js';

const config = {
  ...env,
  GEMINI_API_KEY: 'fake-key-for-tests',
  GEMINI_MODEL: 'test-model',
  GEMINI_TIMEOUT_MS: 12_345,
};
const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };
const ask = (over = {}, cfg = config) =>
  generateJson(
    {
      system: 'SYSTEM RULES',
      parts: ['block one', 'block two'],
      schema,
      maxOutputTokens: 321,
      ...over,
    },
    cfg,
  );
const reply = (text, usage = { total_input_tokens: 11, total_output_tokens: 7 }) => ({
  output_text: text,
  usage,
});
const apiError = (status, headers) =>
  Object.assign(new Error('provider text that must never be stored'), {
    name: 'APIError',
    status,
    headers,
  });

beforeEach(() => {
  sdk.create.mockReset();
});

describe('the outgoing request', () => {
  it('is exactly: model, system instruction, one input, JSON schema, store false', () => {
    expect(
      buildRequest({ system: 'S', parts: ['a', 'b'], schema, maxOutputTokens: 50 }, config),
    ).toEqual({
      model: 'test-model',
      system_instruction: 'S',
      input: 'a\n\nb',
      response_format: { type: 'text', mime_type: 'application/json', schema },
      generation_config: { max_output_tokens: 50, temperature: 0.2 },
      store: false,
    });
  });

  it('has no tools, no previous interaction, store false, a system instruction and the schema', async () => {
    sdk.create.mockResolvedValue(reply('{"ok":true}'));
    await ask();
    const [request] = sdk.create.mock.calls[0];
    expect(request).not.toHaveProperty('tools');
    expect(request).not.toHaveProperty('previous_interaction_id');
    expect(request).not.toHaveProperty('tool_choice');
    expect(request).not.toHaveProperty('background');
    expect(request.store).toBe(false);
    expect(request.system_instruction).toBe('SYSTEM RULES');
    expect(request.response_format.schema).toBe(schema);
    expect(request.response_format.mime_type).toBe('application/json');
    expect(request.input).toBe('block one\n\nblock two');
    expect(request.generation_config.max_output_tokens).toBe(321);
  });

  it('the untrusted blocks travel in `input`, never in the system instruction', async () => {
    sdk.create.mockResolvedValue(reply('{"ok":true}'));
    await ask({ system: 'RULES ONLY', parts: ['<<<BEGIN x>>> hostile <<<END x>>>'] });
    const [request] = sdk.create.mock.calls[0];
    expect(request.system_instruction).not.toContain('hostile');
    expect(request.input).toContain('hostile');
  });

  it('uses the configured timeout and switches the SDK own retries off (each call must pass the budget)', async () => {
    sdk.create.mockResolvedValue(reply('{"ok":true}'));
    await ask();
    expect(sdk.create.mock.calls[0][1]).toEqual({
      timeout_ms: 12_345,
      retries: { strategy: 'none' },
    });
    await ask({ timeoutMs: 3_000 });
    expect(sdk.create.mock.calls[1][1].timeout_ms).toBe(3_000);
  });

  it('the API key goes to the client constructor only, never into the request', async () => {
    sdk.create.mockResolvedValue(reply('{"ok":true}'));
    await ask();
    expect(sdk.ctor).toContainEqual({ apiKey: 'fake-key-for-tests' }); // the client is cached per key
    expect(JSON.stringify(sdk.create.mock.calls[0])).not.toContain('fake-key-for-tests');
  });
});

describe('replies', () => {
  it('returns parsed JSON, the model name and the token counts', async () => {
    sdk.create.mockResolvedValue(reply(' {"ok": true} '));
    expect(await ask()).toEqual({
      json: { ok: true },
      model: 'test-model',
      inputTokens: 11,
      outputTokens: 7,
    });
  });
  it('reads the text from the model_output step when output_text is missing', async () => {
    sdk.create.mockResolvedValue({
      steps: [
        { type: 'thought' },
        { type: 'model_output', content: [{ text: '{"ok":' }, { text: 'false}' }] },
      ],
    });
    expect((await ask()).json).toEqual({ ok: false });
  });
  it('missing usage is zero tokens, not a crash', async () => {
    sdk.create.mockResolvedValue({ output_text: '{"ok":true}' });
    expect(await ask()).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  });
  it.each([
    ['', 'empty_output'],
    ['   ', 'empty_output'],
    ['not json', 'invalid_json'],
    ['{"ok":', 'invalid_json'],
  ])('%j -> %s', async (text, code) => {
    sdk.create.mockResolvedValue(reply(text));
    await expect(ask()).rejects.toMatchObject({ name: 'LlmError', code });
  });
  it('no output at all is empty_output', async () => {
    sdk.create.mockResolvedValue({});
    await expect(ask()).rejects.toMatchObject({ code: 'empty_output' });
  });
});

describe('failures become short codes, and the provider message is dropped', () => {
  it.each([
    [apiError(429), 'rate_limited'],
    [apiError(500), 'unavailable'],
    [apiError(503), 'unavailable'],
    [apiError(504), 'timeout'],
    [apiError(408), 'timeout'],
    [apiError(401), 'auth_failed'],
    [apiError(403), 'auth_failed'],
    [apiError(400), 'bad_request'],
    [apiError(404), 'bad_request'],
    [Object.assign(new Error('x'), { name: 'RequestTimeoutError' }), 'timeout'],
    [Object.assign(new Error('x'), { name: 'RequestAbortedError' }), 'timeout'],
    [Object.assign(new Error('x'), { name: 'ConnectionError' }), 'unavailable'],
    [new Error('something else'), 'unknown'],
  ])('%s -> %s', async (err, code) => {
    sdk.create.mockRejectedValue(err);
    const thrown = await ask().catch((e) => e);
    expect(thrown).toBeInstanceOf(LlmError);
    expect(thrown.code).toBe(code);
    expect(thrown.message).toBe(code);
    expect(JSON.stringify(thrown)).not.toContain('provider text');
  });

  it('a 429 carries Retry-After (capped at five minutes) when the provider sends it', async () => {
    sdk.create.mockRejectedValue(apiError(429, new Headers({ 'retry-after': '17' })));
    expect((await ask().catch((e) => e)).retryAfterMs).toBe(17_000);
    sdk.create.mockRejectedValue(apiError(429, new Headers({ 'retry-after': '99999' })));
    expect((await ask().catch((e) => e)).retryAfterMs).toBe(300_000);
    sdk.create.mockRejectedValue(apiError(429));
    expect((await ask().catch((e) => e)).retryAfterMs).toBeUndefined();
  });
});

describe('not configured', () => {
  const noKey = { ...config, GEMINI_API_KEY: undefined };
  it('isConfigured follows the key', () => {
    expect(isConfigured(config)).toBe(true);
    expect(isConfigured(noKey)).toBe(false);
    expect(isConfigured({ ...config, GEMINI_API_KEY: '' })).toBe(false);
  });
  it('asking without a key is a not_configured error and never reaches the SDK', async () => {
    await expect(ask({}, noKey)).rejects.toMatchObject({ code: 'not_configured' });
    expect(sdk.create).not.toHaveBeenCalled();
  });
});
