# Engineering notes

Work in progress. Sections are added as the code they describe is finished (see PRD 22 for the full outline).

## Atomicity: what is one write, and what is not

MongoDB makes a single-document update atomic. Where a rule must hold under concurrency, it is part of one update's filter or pipeline.

| Rule | How it is enforced |
| --- | --- |
| Notes and calls capped at 200 | Update filter `notes.199: { $exists: false }`. Of any number of racing appends, the 201st matches nothing. |
| `firstResponseAt` set once by a **call log** | One pipeline `updateOne` that appends the call and sets `firstResponseAt: { $ifNull: ['$firstResponseAt', at] }`. No window between the two. |
| Lead status moves | `findOneAndUpdate` filtered on the status and version that were read, up to 3 attempts (`services/stateMachine.js`). |
| Public form replays | Unique partial index on `(businessId, source, externalId)`; the duplicate-key error returns the existing lead. |

### Remaining non-atomic path

- **`firstResponseAt` after a status move out of `new`.** The move is written first (atomic, with its history entry), then `markFirstResponse` sets `firstResponseAt` with an `updateOne` filtered on `firstResponseAt: null` (`afterMove` in `services/leadPipeline.js`). Both writes are individually atomic and the second can never overwrite an existing value, but a crash or database error **between** them leaves a lead that moved on without a first-response time. The failure direction is safe: the lead would count as "awaiting reply" in speed-to-lead until a call is logged. It is not repaired automatically. If it ever matters, the options are a repair sweep (`status != new`, `firstResponseAt: null`, first history entry out of `new` not to `lost`) or extending the state machine to accept an update pipeline for the move itself.
- **Counters and limits in memory.** The public-form rate limiters are per process and reset on restart (PRD decision D17).

## Search

Inbox search is an escaped substring match inside one business and cannot use an index; see the README known limits.
