// Job handlers by job type. Each is `{ run(job), onGiveUp?(job, code) }`: `run` must be idempotent
// (running a job twice leaves the same stored state), and `onGiveUp` is called once when the job
// has failed for good, so the thing it was about can show a clear "failed" state.
//
// Sprint 2 slice 3 adds `triage_lead`. Until a type has a handler, jobs of that type fail with
// `no_handler`, so nothing is enqueued for a type that has none (see server.js).
export const handlers = {};
