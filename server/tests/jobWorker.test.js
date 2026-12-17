import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Job } from '../src/models/Job.js';
import { enqueue, claimNext, LOCK_MS } from '../src/jobs/queue.js';
import { createWorker, JobError } from '../src/jobs/worker.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

const T0 = new Date('2026-12-17T10:00:00.000Z').getTime();

// A pino-shaped logger that keeps everything it is given, so tests can look for leaked data.
function spyLogger() {
  const lines = [];
  const rec = (level) => (obj, msg) => lines.push({ level, obj, msg });
  return { lines, info: rec('info'), warn: rec('warn'), error: rec('error') };
}

function setup({ handlers, periodic, clock } = {}) {
  const logger = spyLogger();
  const time = { ms: clock ?? T0 };
  const worker = createWorker({
    handlers,
    periodic,
    pollMs: 10,
    logger,
    now: () => new Date(time.ms),
  });
  return { worker, logger, time };
}
const add = (over = {}) =>
  enqueue({ type: 'triage_lead', payload: { leadId: 'l1' }, runAt: new Date(T0), ...over });
const one = () => Job.findOne().lean();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(5);
  }
  throw new Error('condition not reached');
}

beforeAll(async () => {
  await startDb();
  await Job.init();
});
afterAll(stopDb);
beforeEach(clearDb);

describe('tick: running jobs', () => {
  it('runs a due job with its payload and marks it done', async () => {
    const seen = [];
    const { worker } = setup({
      handlers: { triage_lead: { run: async (job) => seen.push(job.payload) } },
    });
    await add();
    expect(await worker.tick()).toBe(1);
    expect(seen).toEqual([{ leadId: 'l1' }]);
    expect(await one()).toMatchObject({ status: 'done', attempts: 1 });
    expect(await worker.tick()).toBe(0); // nothing left
  });

  it('does not touch a job that is not due yet', async () => {
    const { worker, time } = setup({ handlers: { triage_lead: { run: async () => {} } } });
    await add({ runAt: new Date(T0 + 5000) });
    expect(await worker.tick()).toBe(0);
    time.ms = T0 + 5000;
    expect(await worker.tick()).toBe(1);
  });

  it('handles at most five jobs per tick, one after another', async () => {
    const order = [];
    let active = 0;
    let maxActive = 0;
    const { worker } = setup({
      handlers: {
        triage_lead: {
          run: async (job) => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            await sleep(2);
            order.push(job.payload.n);
            active -= 1;
          },
        },
      },
    });
    for (let n = 0; n < 8; n += 1) await add({ payload: { n } });
    expect(await worker.tick()).toBe(5);
    expect(await worker.tick()).toBe(3);
    expect(maxActive).toBe(1);
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('tick: failures', () => {
  it('an unknown error is retried with backoff and only its class name is logged, never its message', async () => {
    const { worker, logger, time } = setup({
      handlers: {
        triage_lead: {
          run: async () => {
            throw new Error('lead Rahul Sharma 9876543210 could not be triaged');
          },
        },
      },
    });
    await add();
    await worker.tick();
    expect(await one()).toMatchObject({
      status: 'queued',
      attempts: 1,
      lastError: 'handler_error',
      runAt: new Date(time.ms + 20_000),
    });
    const everything = JSON.stringify(logger.lines);
    expect(everything).not.toMatch(/Rahul|9876543210|could not be triaged/);
    expect(logger.lines.some((l) => l.obj.errName === 'Error')).toBe(true);
  });

  it('a JobError carries its own code and retry policy', async () => {
    const { worker } = setup({
      handlers: {
        triage_lead: {
          run: async () => {
            throw new JobError('invalid_output', { retryable: false });
          },
        },
      },
    });
    await add();
    await worker.tick();
    expect(await one()).toMatchObject({
      status: 'failed',
      lastError: 'invalid_output',
      attempts: 1,
    });
  });

  it('a deferral (budget spacing) does not use up an attempt', async () => {
    let calls = 0;
    const { worker, time } = setup({
      handlers: {
        triage_lead: {
          run: async () => {
            calls += 1;
            if (calls < 3) throw new JobError('too_soon', { deferMs: 4000 });
          },
        },
      },
    });
    await add({ maxAttempts: 1 });
    await worker.tick();
    expect(await one()).toMatchObject({ status: 'queued', attempts: 0, lastError: 'too_soon' });
    expect(await worker.tick()).toBe(0); // 4 s have not passed
    time.ms += 4000;
    await worker.tick();
    time.ms += 4000;
    await worker.tick();
    expect(await one()).toMatchObject({ status: 'done', attempts: 1 });
    expect(calls).toBe(3);
  });

  it('runs the handler four times, then fails the job and calls onGiveUp exactly once', async () => {
    const gaveUp = [];
    let runs = 0;
    const { worker, time } = setup({
      handlers: {
        triage_lead: {
          run: async () => {
            runs += 1;
            throw new JobError('upstream_error');
          },
          onGiveUp: async (job, code) => gaveUp.push([String(job._id), code]),
        },
      },
    });
    const { job } = await add();
    for (let i = 0; i < 6; i += 1) {
      await worker.tick();
      time.ms += 2 * 60_000; // beyond the longest backoff (80 s)
    }
    expect(runs).toBe(4);
    expect(await one()).toMatchObject({
      status: 'failed',
      attempts: 4,
      lastError: 'upstream_error',
    });
    expect(gaveUp).toEqual([[String(job._id), 'upstream_error']]);
  });

  it('a job type with no handler fails at once as no_handler', async () => {
    const { worker } = setup({ handlers: {} });
    await add();
    await worker.tick();
    expect(await one()).toMatchObject({ status: 'failed', lastError: 'no_handler', attempts: 1 });
  });

  it('an onGiveUp that throws is logged and does not break the tick', async () => {
    const { worker, logger } = setup({
      handlers: {
        triage_lead: {
          run: async () => {
            throw new JobError('nope', { retryable: false });
          },
          onGiveUp: async () => {
            throw new Error('secret 9876543210');
          },
        },
      },
    });
    await add();
    await add({ payload: { leadId: 'l2' } });
    expect(await worker.tick()).toBe(2);
    expect(JSON.stringify(logger.lines)).not.toContain('9876543210');
  });
});

describe('two workers, restarts and shutdown', () => {
  it('two workers racing over the same jobs never run one twice', async () => {
    for (let round = 0; round < 5; round += 1) {
      await clearDb();
      const runs = [];
      const handlers = {
        triage_lead: {
          run: async (job) => {
            await sleep(1);
            runs.push(String(job._id));
          },
        },
      };
      const a = setup({ handlers }).worker;
      const b = setup({ handlers }).worker;
      for (let n = 0; n < 24; n += 1) await add({ payload: { n } });
      const drain = async (w) => {
        while ((await Job.countDocuments({ status: { $in: ['queued', 'running'] } })) > 0)
          await w.tick();
      };
      await Promise.all([drain(a), drain(b)]);
      expect(runs, `round ${round}`).toHaveLength(24);
      expect(new Set(runs).size).toBe(24);
      expect(await Job.countDocuments({ status: 'done', attempts: 1 })).toBe(24);
    }
  });

  it('restart mid-job: a job whose worker died is finished by the next worker after the lock expires', async () => {
    await add();
    await claimNext({ now: new Date(T0) }); // the old process claimed it and died
    const ran = [];
    const { worker, time } = setup({
      handlers: { triage_lead: { run: async (j) => ran.push(j.attempts) } },
    });
    expect(await worker.tick()).toBe(0); // lock still valid
    time.ms = T0 + LOCK_MS + 1;
    expect(await worker.tick()).toBe(1);
    expect(ran).toEqual([2]);
    expect(await one()).toMatchObject({ status: 'done', attempts: 2 });
  });

  it('a job that exhausted its attempts by dying is failed and reported through onGiveUp', async () => {
    const gaveUp = [];
    await add({ maxAttempts: 1 });
    await claimNext({ now: new Date(T0) }); // attempt 1 of 1, then the process dies
    const { worker, time } = setup({
      handlers: {
        triage_lead: { run: async () => {}, onGiveUp: async (j, code) => gaveUp.push(code) },
      },
    });
    time.ms = T0 + LOCK_MS + 1;
    expect(await worker.tick()).toBe(0);
    expect(await one()).toMatchObject({ status: 'failed', lastError: 'lock_expired' });
    expect(gaveUp).toEqual(['lock_expired']);
  });

  it('start() polls by itself; stop() waits for the job in progress and takes no new ones', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    let started = false;
    const { worker } = setup({
      handlers: {
        triage_lead: {
          run: async () => {
            started = true;
            await gate;
          },
        },
      },
    });
    await add();
    worker.start();
    await until(() => started);
    let stopped = false;
    const stopping = worker.stop().then(() => (stopped = true));
    await sleep(40);
    expect(stopped).toBe(false); // the job is still running
    release();
    await stopping;
    expect(await one()).toMatchObject({ status: 'done' }); // finished, not abandoned
    await add({ payload: { leadId: 'after-stop' } });
    await sleep(60);
    expect(await Job.countDocuments({ status: 'queued' })).toBe(1); // nothing polls any more
  });
});

describe('periodic tasks', () => {
  it('run on the first tick, then no more often than everyMs; a failing one does not stop the rest', async () => {
    const calls = [];
    const { worker, time, logger } = setup({
      handlers: {},
      periodic: [
        { name: 'sweep', everyMs: 60_000, run: async (now) => calls.push(now.getTime()) },
        {
          name: 'broken',
          everyMs: 1,
          run: async () => {
            throw new Error('contains 9876543210');
          },
        },
      ],
    });
    await worker.tick();
    time.ms += 30_000;
    await worker.tick();
    time.ms += 30_000;
    await worker.tick();
    expect(calls).toEqual([T0, T0 + 60_000]);
    expect(JSON.stringify(logger.lines)).not.toContain('9876543210');
    expect(logger.lines.filter((l) => l.msg === 'Periodic task failed').length).toBe(3);
  });
});
