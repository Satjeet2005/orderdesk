// The live eval: 62 real Gemini calls on fictional data, through the real triage and reply code,
// against a throwaway in-memory database. Writes docs/eval-results.md.
//
//   npm run eval                       prints the plan and refuses (no calls)
//   npm run eval -- --yes --used-today 0
//
// Run it only when the owner asks. It never prints the API key or a request header.

import { writeFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const valueOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const out = (s = '') => process.stdout.write(`${s}\n`);
const err = (s) => process.stderr.write(`${s}\n`);

let env;
try {
  ({ env } = await import('../src/config/env.js'));
} catch {
  err('Could not load the server configuration. Check that server/.env exists and is valid.');
  process.exit(2);
}
const { loadCases } = await import('../eval/lib/cases.js');
const { planRun } = await import('../eval/lib/preflight.js');

const cases = loadCases();
const usedToday = Number(valueOf('--used-today', '0'));
const plan = planRun({ config: env, cases, usedToday, confirmed: flag('--yes') });
for (const line of plan.lines) out(line);
if (!plan.ok) {
  err(plan.reason);
  process.exit(2);
}

const { MongoMemoryServer } = await import('mongodb-memory-server');
const { default: mongoose } = await import('mongoose');
const { generateJson } = await import('../src/services/ai/llmService.js');
const { runEval } = await import('../eval/lib/runner.js');
const { renderReport, summarize } = await import('../eval/lib/report.js');

const outPath = new URL(valueOf('--out', '../../docs/eval-results.md'), import.meta.url);
const mongod = await MongoMemoryServer.create();
let exitCode = 0;
try {
  await mongoose.connect(mongod.getUri(), { dbName: 'eval' });
  out(`\nStarting. Model calls are spaced ${env.AI_MIN_INTERVAL_MS} ms apart.`);
  const run = await runEval({
    cases,
    llm: generateJson,
    config: env,
    maxCalls: plan.maxCalls,
    intervalMs: env.AI_MIN_INTERVAL_MS,
    onProgress: ({ id }) => process.stdout.write(`${id} `),
  });
  out('');
  const report = renderReport(run, {
    date: new Date().toISOString().slice(0, 10),
    model: env.GEMINI_MODEL,
    planned: plan.planned,
    versions: { triage: 1, reply: 1, hostile: 1 },
  });
  await writeFile(outPath, report, 'utf8');
  const s = summarize(run);
  out(`Cases run: ${s.casesRun} of ${s.casesPlanned}. Model calls made: ${s.callsMade}.`);
  if (run.halted) {
    exitCode = 1;
    out(
      `STOPPED: ${run.halted.reason} (at ${run.halted.atCase ?? 'start'}). Results are partial and labelled so.`,
    );
  }
  out('Wrote docs/eval-results.md');
} catch (e) {
  exitCode = 1;
  err(
    `Eval failed: ${String(e?.message ?? e)
      .split(env.GEMINI_API_KEY ?? '\u0000')
      .join('[redacted]')
      .slice(0, 400)}`,
  );
} finally {
  await mongoose.disconnect().catch(() => {});
  await mongod.stop().catch(() => {});
}
process.exit(exitCode);
