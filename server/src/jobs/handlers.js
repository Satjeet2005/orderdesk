// Job handlers by job type. Each is `{ run(job), onGiveUp?(job, code) }`: `run` must be idempotent
// (running a job twice leaves the same stored state), and `onGiveUp` is called once when the job
// has failed for good, so the thing it was about can show a clear "failed" state.
// A type with no handler fails with `no_handler`, so nothing is enqueued for one (see server.js).
import { triageHandler } from '../services/ai/triageService.js';

export const handlers = { triage_lead: triageHandler };
