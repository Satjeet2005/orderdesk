import { claimNext, complete, fail, failExhaustedStuck, LOCK_MS } from './queue.js';

/**
 * A handler failure the worker understands. `code` is a short lowercase code (it is stored as
 * `lastError`, never a message). `retryable: false` fails the job at once; `deferMs` puts it back
 * for later without counting an attempt.
 */
export class JobError extends Error {
  constructor(code, { retryable = true, deferMs } = {}) {
    super(code);
    this.name = 'JobError';
    this.code = code;
    this.retryable = retryable;
    this.deferMs = deferMs;
  }
}

const MAX_JOBS_PER_TICK = 5;

/**
 * The in-process worker. Started from server.js, never from createApp, so tests and the API alone
 * never poll. Jobs run one after another (the AI budget spaces calls anyway).
 *
 * @param {object} opts
 * @param {Record<string, { run(job): Promise<void>, onGiveUp?(job, code): Promise<void> }>} opts.handlers
 * @param {Array<{ name: string, everyMs: number, run(now: Date): Promise<unknown> }>} [opts.periodic]
 * @param {number} opts.pollMs
 * @param {() => Date} [opts.now]  injectable clock for tests
 * @param {object} opts.logger     pino-like; only ids, types and codes are ever logged
 */
export function createWorker({
  handlers,
  periodic = [],
  pollMs,
  lockMs = LOCK_MS,
  now = () => new Date(),
  logger,
}) {
  let timer = null;
  let running = false;
  let stopping = false;
  let inFlight = Promise.resolve();
  const lastRun = new Map();

  async function runPeriodic() {
    for (const task of periodic) {
      const at = now();
      const last = lastRun.get(task.name);
      if (last !== undefined && at.getTime() - last < task.everyMs) continue;
      lastRun.set(task.name, at.getTime());
      try {
        await task.run(at);
      } catch (err) {
        logger.error({ task: task.name, errName: err?.name }, 'Periodic task failed');
      }
    }
  }

  async function execute(job) {
    const handler = handlers[job.type];
    if (!handler) return finish(job, 'no_handler', { retryable: false });
    try {
      await handler.run(job);
    } catch (err) {
      if (err instanceof JobError) {
        return finish(job, err.code, { retryable: err.retryable, deferMs: err.deferMs });
      }
      // Unknown error: its message may carry personal data, so only the class name is kept.
      logger.error(
        { jobId: String(job._id), type: job.type, errName: err?.name },
        'Job handler threw',
      );
      return finish(job, 'handler_error', { retryable: true });
    }
    if (!(await complete(job, { now: now() }))) {
      logger.warn(
        { jobId: String(job._id), type: job.type },
        'Job claim was lost before completion',
      );
    }
  }

  async function finish(job, code, options) {
    const result = await fail(job, code, { now: now(), ...options });
    if (result.outcome === 'failed') await giveUp(job, code);
    logger.info(
      {
        jobId: String(job._id),
        type: job.type,
        attempts: job.attempts,
        code,
        outcome: result.outcome,
      },
      'Job did not complete',
    );
  }

  async function giveUp(job, code) {
    try {
      await handlers[job.type]?.onGiveUp?.(job, code);
    } catch (err) {
      logger.error(
        { jobId: String(job._id), type: job.type, errName: err?.name },
        'onGiveUp threw',
      );
    }
  }

  /** One pass: periodic tasks, stuck-job recovery, then up to a few due jobs. Returns jobs handled. */
  async function tick() {
    await runPeriodic();
    for (const dead of await failExhaustedStuck({ now: now() })) await giveUp(dead, 'lock_expired');
    let handled = 0;
    while (handled < MAX_JOBS_PER_TICK && !stopping) {
      const job = await claimNext({ now: now(), lockMs });
      if (!job) break;
      handled += 1;
      await execute(job);
    }
    return handled;
  }

  function schedule() {
    if (stopping) return;
    timer = setTimeout(async () => {
      running = true;
      inFlight = tick()
        .catch((err) => logger.error({ errName: err?.name }, 'Worker tick failed'))
        .finally(() => {
          running = false;
          schedule();
        });
    }, pollMs);
    timer.unref?.();
  }

  return {
    tick,
    start() {
      if (timer || running || stopping) return;
      logger.info({ pollMs }, 'Job worker started');
      schedule();
    },
    /** Stops polling and waits for the job in progress, so a shutdown never abandons one half done. */
    async stop() {
      stopping = true;
      clearTimeout(timer);
      timer = null;
      await inFlight;
    },
  };
}
