import { z } from 'zod';
import { parseKey } from '../utils/aesKey.js';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
    CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
    JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
    JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters'),
    ACCESS_TOKEN_TTL: z.string().min(1).default('15m'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
    // Signs the form render tokens. Optional: derived from JWT_ACCESS_SECRET with a domain label when unset.
    FORM_TOKEN_SECRET: z
      .string()
      .min(16, 'FORM_TOKEN_SECRET must be at least 16 characters')
      .optional(),
    // Where the client app is served. Used to build the hosted form link and the embed snippet.
    PUBLIC_APP_URL: z
      .string()
      .url()
      .default('http://localhost:5173')
      .transform((v) => v.replace(/\/+$/, '')),
    // Where this API is reachable from outside (builds the webhook URL shown in settings). Optional.
    PUBLIC_API_URL: z
      .string()
      .url()
      .optional()
      .transform((v) => v?.replace(/\/+$/, '')),
    PUBLIC_FORM_RATE_PER_HOUR: z.coerce.number().int().positive().default(20),
    APP_NAME: z.string().min(1).default('Jawab'),
    // The time zone "a day" means for budgets, reports and the demo reset (an IANA name).
    TZ_APP: z
      .string()
      .min(1)
      .default('Asia/Kolkata')
      .refine((tz) => {
        try {
          new Intl.DateTimeFormat('en-CA', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'TZ_APP must be a valid IANA time zone, for example Asia/Kolkata'),
    // How often the in-process worker looks for a job, in milliseconds.
    JOB_POLL_MS: z.coerce.number().int().min(100).default(2000),
    // AI budget (PRD 11.1). Defaults are conservative guesses until the real per-model limits from
    // AI Studio are known; the global cap and the interval protect the shared free-tier key.
    AI_DAILY_CALLS_PER_AGENCY: z.coerce.number().int().min(0).default(40),
    AI_DAILY_CALLS_SANDBOX_AGENCY: z.coerce.number().int().min(0).default(25),
    AI_DAILY_CALLS_GLOBAL: z.coerce.number().int().min(0).default(250),
    // Least time between two model calls across the whole deployment (about 15 per minute).
    AI_MIN_INTERVAL_MS: z.coerce.number().int().min(0).default(6000),
    // Calls per agency per day kept back for signed-in people (Re-run, Draft reply). Triage jobs for
    // leads that arrived through the PUBLIC form or webhook may only use (limit - reserve), so bots
    // on the open demo form cannot use up the calls a visitor needs for their own Re-run.
    AI_DEMO_RESERVE: z.coerce.number().int().min(0).default(10),
    // Gemini. The key is optional: without it AI is simply "not configured" and nothing crashes.
    // An empty value (GEMINI_API_KEY=) means "not set", not an invalid configuration.
    GEMINI_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
    GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
    GEMINI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(55000).default(20000),
    // "free": only demo and sandbox agencies may use AI (free-tier input may be used by Google to
    // improve its products, so real client leads must never reach it). "paid": every agency.
    GEMINI_TIER: z.enum(['free', 'paid']).default('free'),
    // Encrypts webhook secrets (AES-256-GCM). 32 random bytes, base64: `openssl rand -base64 32`.
    // Optional so the app starts without integrations, but a value that is set must be a real key,
    // and production requires it. An empty value means "not set".
    SECRETS_ENC_KEY: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z
        .string()
        .refine(
          (v) => parseKey(v) !== null,
          'SECRETS_ENC_KEY must be 32 random bytes, base64 encoded',
        )
        .optional(),
    ),
    // z.coerce.boolean would treat the string "false" as true, so spell it out.
    DEMO_MODE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV === 'production' && !value.SECRETS_ENC_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['SECRETS_ENC_KEY'],
        message: 'SECRETS_ENC_KEY is required in production',
      });
    }
  });

// Pure function so tests can validate arbitrary env objects.
export function parseEnv(source) {
  const result = schema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return Object.freeze(result.data);
}

// The only place in the codebase allowed to read process.env.
export const env = parseEnv(process.env);
