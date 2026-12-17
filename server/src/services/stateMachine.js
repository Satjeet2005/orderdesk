import { AppError } from '../utils/AppError.js';

const MAX_ATTEMPTS = 3;

/**
 * Generic, role-aware state machine over a Mongoose model.
 *
 * `table[from][to]` is the list of roles allowed to make that move; a status with an empty
 * object is terminal. The model must have `status`, `version` (number) and `statusHistory`
 * (array of { status, at, by, ... }) fields. Extracted from an earlier workflow engine, so the
 * error rules are the same:
 *
 *   1. document not found in the caller's scope        -> NOT_FOUND (404, via `notFound()`)
 *   2. client's expectedVersion is stale               -> CONFLICT (409, details = current doc)
 *   3. target no role can reach, or pair not in table  -> INVALID_TRANSITION (409)
 *   4. target some role can reach but this role never  -> FORBIDDEN (403)
 *
 * The version check comes BEFORE the transition check, so a client holding a stale copy always
 * gets CONFLICT (and the fresh document) even if its move no longer makes sense.
 */
export function createStateMachine({
  table,
  model,
  toDto = (doc) => doc,
  notFound = () => new AppError('NOT_FOUND', 'Not found'),
  // Called once after a move was written (never on a conflict or a refusal), with the status the
  // document had before. For follow-up writes that depend on the move, such as first-response time.
  afterMove,
}) {
  const invalid = (from, to) =>
    new AppError('INVALID_TRANSITION', `Cannot move from ${from} to ${to}`);

  // Throws INVALID_TRANSITION or FORBIDDEN, or returns when the move is allowed.
  // FORBIDDEN only when this role can never reach `to` from any status (a viewer asking for
  // "published"). If the role can reach `to` from some other status, a wrong-state attempt is
  // INVALID_TRANSITION (a 409 the UI can explain: "this item is no longer in that state").
  function assertAllowed(from, to, role) {
    const rolesForTarget = new Set(Object.values(table).flatMap((targets) => targets[to] ?? []));
    if (rolesForTarget.size === 0) throw invalid(from, to);
    if (!rolesForTarget.has(role)) {
      throw new AppError('FORBIDDEN', 'You do not have permission to do this');
    }
    if (!table[from]?.[to]?.includes(role)) throw invalid(from, to);
  }

  /**
   * Moves one document to `to`.
   * - `scope`: extra filter (e.g. { agencyId, businessId }) applied to every read and write.
   * - `expectedVersion`: optional optimistic-concurrency check.
   * - `set` / `historyExtra`: extra fields written with the move and stored on the history entry.
   *
   * Each attempt reads the document, validates the move, then writes with an atomic
   * findOneAndUpdate filtered on the status AND version it read. If another writer got in
   * between, the filter matches nothing and we re-read and re-validate, so two racing moves can
   * never both succeed and the document is never left half-updated.
   */
  async function transition({
    id,
    to,
    actor,
    scope = {},
    expectedVersion,
    set = {},
    historyExtra = {},
  }) {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const doc = await model.findOne({ _id: id, ...scope }).lean();
      if (!doc) throw notFound();

      if (expectedVersion !== undefined && doc.version !== expectedVersion) {
        throw new AppError('CONFLICT', 'Record was updated by someone else', toDto(doc));
      }

      assertAllowed(doc.status, to, actor.role);

      const now = new Date();
      const updated = await model
        .findOneAndUpdate(
          { _id: doc._id, ...scope, status: doc.status, version: doc.version },
          {
            $set: { ...set, status: to },
            $inc: { version: 1 },
            $push: { statusHistory: { ...historyExtra, status: to, at: now, by: actor.id } },
          },
          { returnDocument: 'after' },
        )
        .lean();
      if (updated) {
        await afterMove?.({ from: doc.status, to, updated, actor });
        return toDto(updated);
      }
    }
    throw new AppError('CONFLICT', 'Record is being updated by someone else, please retry');
  }

  return { assertAllowed, transition };
}
