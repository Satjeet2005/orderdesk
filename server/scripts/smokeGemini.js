// One real Gemini smoke run: ONE triage call and ONE reply-draft call on a made-up lead, through the
// real code paths (runTriage, createReply, guards, llmService) against a throwaway in-memory database.
// It never touches a real database, never prints the key or any header, and uses fictional data only.
//
//   npm run smoke:gemini -- --yes
//
// Hard maximum of 4 model calls in the whole run (each step may retry once on an unusable answer).
// A 429, a rejected model or schema, or an unexpected response shape stops the run at once, labelled.

const HARD_MAX_CALLS = 4;
const out = (s = '') => process.stdout.write(`${s}\n`);
const err = (s) => process.stderr.write(`${s}\n`);

if (!process.argv.includes('--yes')) {
  err('Refusing to run: this makes real Gemini calls (planned: 2, hard maximum: 4).');
  err('Run again with --yes to confirm.');
  process.exit(2);
}

let env;
try {
  ({ env } = await import('../src/config/env.js'));
} catch {
  err('Could not load the server configuration. Check that server/.env exists and is valid.');
  process.exit(2);
}
if (!env.GEMINI_API_KEY) {
  err(
    'GEMINI_API_KEY is not set, so there is nothing to call. Set it in server/.env and run again.',
  );
  process.exit(2);
}

const { MongoMemoryServer } = await import('mongodb-memory-server');
const { default: mongoose } = await import('mongoose');
const { Agency } = await import('../src/models/Agency.js');
const { Business } = await import('../src/models/Business.js');
const { Lead } = await import('../src/models/Lead.js');
const { runTriage } = await import('../src/services/ai/triageService.js');
const { createReply } = await import('../src/services/replyService.js');
const { buildTriageSchema } = await import('../src/services/ai/triageSchema.js');
const { generateJson, LlmError } = await import('../src/services/ai/llmService.js');

const key = env.GEMINI_API_KEY;
const scrub = (text) =>
  String(text ?? '')
    .split(key)
    .join('[redacted]')
    .slice(0, 800);

// Shape only: key names and value types, never values.
function shapeOf(value, depth = 0) {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    return value.length && depth < 4
      ? [`array(${value.length}) of`, shapeOf(value[0], depth + 1)]
      : `array(${value.length})`;
  }
  if (typeof value === 'string') return `string(${value.length})`;
  if (typeof value !== 'object') return typeof value;
  if (depth >= 4) return 'object';
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shapeOf(v, depth + 1)]));
}

const calls = [];
let halted = null; // set when the run must stop at once

// The only door to the model in this run: counts, times, records, and refuses a 5th call or any call after a stop.
async function llm(request, config) {
  if (halted) throw new LlmError('unknown');
  if (calls.length >= HARD_MAX_CALLS) {
    halted = 'hard maximum of model calls reached';
    throw new LlmError('unknown');
  }
  const entry = { n: calls.length + 1, system: undefined, started: Date.now() };
  calls.push(entry);
  try {
    const result = await generateJson(
      {
        ...request,
        inspect: ({ interaction, error }) => {
          if (interaction) entry.shape = shapeOf(interaction);
          if (error) {
            entry.error = {
              name: String(error.name ?? ''),
              status: error.status ?? error.statusCode ?? null,
              message: scrub(error.message),
            };
          }
        },
      },
      config,
    );
    entry.ms = Date.now() - entry.started;
    entry.json = result.json;
    entry.tokens = [result.inputTokens, result.outputTokens];
    return result;
  } catch (e) {
    entry.ms = Date.now() - entry.started;
    entry.code = e?.code ?? 'unknown';
    if (e?.code === 'rate_limited') halted = 'HTTP 429 (rate limited): stopped, nothing retried';
    if (e?.code === 'bad_request' || e?.code === 'auth_failed')
      halted = `model call rejected (${e.code})`;
    throw e;
  }
}

let reported = 0;
function report(title) {
  out(`\n=== ${title}`);
  for (const c of calls.slice(reported)) {
    out(
      `call ${c.n}: ${c.ms ?? '?'} ms, ${c.code ? `error code ${c.code}` : 'ok (the SDK returned a result; it does not expose the HTTP status on success)'}`,
    );
    if (c.shape) out(`  raw response shape: ${JSON.stringify(c.shape)}`);
    if (c.error)
      out(`  raw error: name=${c.error.name} status=${c.error.status} message=${c.error.message}`);
    if (c.tokens) out(`  tokens in/out: ${c.tokens[0]}/${c.tokens[1]}`);
  }
  reported = calls.length;
}

out('Gemini smoke run (planned: 2 model calls: 1 triage, 1 reply draft; hard maximum: 4)');
out(`model: ${env.GEMINI_MODEL}   tier: ${env.GEMINI_TIER}   timeout: ${env.GEMINI_TIMEOUT_MS} ms`);

const mongod = await MongoMemoryServer.create();
let exitCode = 0;
try {
  await mongoose.connect(mongod.getUri(), { dbName: 'smoke' });
  await Promise.all([Lead.init()]);
  // Fictional everything. The phone is in the reserved demo block (+91 00000 xxxxx).
  const agency = await Agency.create({
    name: 'Smoke Demo Agency',
    slug: 'smoke-demo',
    isDemo: true,
  });
  const business = await Business.create({
    agencyId: agency._id,
    name: 'Northstar Realty (smoke test)',
    vertical: 'real_estate',
    city: 'Mohali',
    serviceAreas: ['Sector 70', 'Zirakpur'],
    website: 'https://www.northstar-realty.example',
    whatsappDisplayNumber: '+911234567890',
    knowledge:
      '2BHK flats in Sector 70 start at 55 lakh. 3BHK flats start at 85 lakh. Site visits are free, every day 10am to 6pm.',
  });
  const lead = await Lead.create({
    agencyId: agency._id,
    businessId: business._id,
    source: 'manual',
    contact: { name: 'Demo Asha', phone: '+910000012345', isDemo: true },
    message:
      'Namaste, mujhe Sector 70 Mohali ke paas 2BHK flat chahiye, budget 60 lakh tak hai. Agle mahine tak shift hona hai, jaldi site visit karwa dijiye.',
  });
  const job = {
    _id: 'smoke',
    type: 'triage_lead',
    agencyId: agency._id,
    payload: { leadId: String(lead._id), origin: 'auth' },
    attempts: 1,
    maxAttempts: 1,
  };
  const config = { ...env, AI_MIN_INTERVAL_MS: env.AI_MIN_INTERVAL_MS };

  // ---- 1. triage
  out('\n--- Triage');
  let triageError = null;
  try {
    await runTriage(job, { config, llm });
  } catch (e) {
    triageError = e;
  }
  report('after the triage step');
  const stored = await Lead.findById(lead._id).lean();
  const triageCall = calls[0];
  if (triageCall?.json !== undefined) {
    out('\nmodel JSON (fictional input):');
    out(JSON.stringify(triageCall.json, null, 2));
    const v = buildTriageSchema('real_estate').zod.safeParse(triageCall.json);
    out(
      `\nZod validation of that JSON: ${v.success ? 'PASSED' : `FAILED ${JSON.stringify(v.error.issues)}`}`,
    );
  }
  out(`\nstored result: ai.status=${stored.ai?.status} ai.error=${stored.ai?.error ?? '-'}`);
  if (stored.ai?.status === 'done') {
    out(
      JSON.stringify(
        {
          language: stored.language,
          urgency: stored.ai.urgency,
          score: stored.ai.score,
          extracted: stored.ai.extracted,
          reasons: stored.ai.reasons,
          summary: stored.ai.summary,
          isSpam: stored.ai.isSpam,
        },
        null,
        2,
      ),
    );
  }
  if (triageError || stored.ai?.status !== 'done' || halted) {
    exitCode = 1;
    out(
      `\nSTOPPED after triage${halted ? `: ${halted}` : ''}${triageError ? ` (${triageError.code ?? triageError.name})` : ''}. The reply draft was NOT attempted. Partial results above.`,
    );
  } else {
    // ---- 2. reply draft
    out('\n--- Reply draft');
    const user = {
      id: String(new mongoose.Types.ObjectId()),
      role: 'business_owner',
      agencyId: agency._id,
      businessId: business._id,
    };
    let reply = null;
    let replyError = null;
    try {
      reply = await createReply(user, String(lead._id), { channel: 'whatsapp' }, { config, llm });
    } catch (e) {
      replyError = e;
    }
    report('after the draft step');
    const draftCall = calls[calls.length - 1];
    if (draftCall?.json && typeof draftCall.json === 'object') {
      out(`\nraw model text (before the guards):\n${draftCall.json.text}`);
      out(
        `usedFacts: ${JSON.stringify(draftCall.json.usedFacts)}  language: ${draftCall.json.language}`,
      );
    }
    if (reply) {
      out(`\nguarded draft (what the person would see):\n${reply.text}`);
      out(`guardrail flags: ${JSON.stringify(reply.guardrailFlags)}`);
      out(
        `removed by the guards: ${draftCall?.json?.text === reply.text ? 'nothing' : 'the text changed (compare the two texts above)'}`,
      );
      out(`link: ${reply.link.url ? 'built' : `none (${reply.link.disabledReason})`}`);
    } else {
      exitCode = 1;
      out(
        `\nDRAFT FAILED: ${replyError?.code ?? replyError?.name}: ${replyError?.message}${halted ? ` [${halted}]` : ''}`,
      );
    }
  }
  out(`\nmodel calls made: ${calls.length} (hard maximum ${HARD_MAX_CALLS})`);
} catch (e) {
  exitCode = 1;
  err(`Smoke run failed: ${scrub(e?.message)}`);
} finally {
  await mongoose.disconnect().catch(() => {});
  await mongod.stop().catch(() => {});
}
process.exit(exitCode);
