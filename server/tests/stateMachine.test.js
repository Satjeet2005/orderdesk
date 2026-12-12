import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import mongoose from 'mongoose';
import { createStateMachine } from '../src/services/stateMachine.js';
import { AppError } from '../src/utils/AppError.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

// A toy document and table: the engine knows nothing about leads (or anything else).
// "ghost" is a status no role can ever move TO, like the old "pending".
const STATUSES = ['draft', 'review', 'published', 'archived', 'ghost'];
const ROLES = ['editor', 'admin', 'viewer'];
const TABLE = {
  draft: { review: ['editor', 'admin'], archived: ['admin'] },
  review: { published: ['admin'], draft: ['editor', 'admin'] },
  published: { archived: ['admin'] },
  archived: {},
  ghost: {},
};

const Doc = mongoose.model(
  'ToyDoc',
  new mongoose.Schema({
    tenant: String,
    status: { type: String, enum: STATUSES, default: 'draft' },
    version: { type: Number, default: 0 },
    publishedBy: String,
    statusHistory: [{ status: String, at: Date, by: String, reason: String, _id: false }],
  }),
);

const machine = createStateMachine({
  table: TABLE,
  model: Doc,
  toDto: (d) => ({ id: String(d._id), status: d.status, version: d.version }),
  notFound: () => new AppError('NOT_FOUND', 'Doc not found'),
});

const actor = (role, id = `${role}-1`) => ({ id, role });
const make = (overrides = {}) => Doc.create({ tenant: 'A', ...overrides });
const move = (doc, to, who, extra = {}) =>
  machine.transition({ id: doc._id, to, actor: who, scope: { tenant: 'A' }, ...extra });

beforeAll(async () => {
  await startDb();
});
afterAll(stopDb);
beforeEach(clearDb);

// Written out by hand, NOT derived from TABLE, so a mistake in the table or engine is caught.
const ALLOWED = {
  'draft>review': ['editor', 'admin'],
  'draft>archived': ['admin'],
  'review>published': ['admin'],
  'review>draft': ['editor', 'admin'],
  'published>archived': ['admin'],
};
// Who can ever reach each target, from any status. Nobody reaches "ghost".
const EVER_REACHES = {
  review: ['editor', 'admin'],
  draft: ['editor', 'admin'],
  published: ['admin'],
  archived: ['admin'],
  ghost: [],
};
function expectedOutcome(from, to, role) {
  if (ALLOWED[`${from}>${to}`]?.includes(role)) return 'ok';
  if (EVER_REACHES[to].length === 0) return 'INVALID_TRANSITION';
  if (!EVER_REACHES[to].includes(role)) return 'FORBIDDEN';
  return 'INVALID_TRANSITION';
}

describe('stateMachine: full matrix (every from, to and role)', () => {
  for (const from of STATUSES) {
    for (const role of ROLES) {
      for (const to of STATUSES) {
        const outcome = expectedOutcome(from, to, role);
        it(`${role}: ${from} -> ${to} is ${outcome}`, async () => {
          const doc = await make({ status: from });
          const run = () => move(doc, to, actor(role));
          if (outcome === 'ok') {
            const result = await run();
            expect(result).toEqual({ id: String(doc._id), status: to, version: 1 });
            const saved = await Doc.findById(doc._id).lean();
            expect(saved.statusHistory.at(-1)).toMatchObject({ status: to, by: `${role}-1` });
          } else {
            await expect(run()).rejects.toMatchObject({ code: outcome });
            const untouched = await Doc.findById(doc._id).lean();
            expect(untouched.status).toBe(from);
            expect(untouched.version).toBe(0);
            expect(untouched.statusHistory).toHaveLength(0);
          }
        });
      }
    }
  }
});

describe('stateMachine: error shape and codes', () => {
  it('INVALID_TRANSITION and CONFLICT are 409, FORBIDDEN is 403, NOT_FOUND is 404', async () => {
    const doc = await make({ status: 'archived' });
    const invalid = await move(doc, 'review', actor('admin')).catch((e) => e);
    expect([invalid.code, invalid.status]).toEqual(['INVALID_TRANSITION', 409]);
    const forbidden = await move(doc, 'published', actor('viewer')).catch((e) => e);
    expect([forbidden.code, forbidden.status]).toEqual(['FORBIDDEN', 403]);
    const missing = await move(
      { _id: new mongoose.Types.ObjectId() },
      'review',
      actor('admin'),
    ).catch((e) => e);
    expect([missing.code, missing.status]).toEqual(['NOT_FOUND', 404]);
  });

  it('assertAllowed is usable on its own (no database needed)', () => {
    expect(() => machine.assertAllowed('draft', 'review', 'editor')).not.toThrow();
    expect(() => machine.assertAllowed('draft', 'published', 'editor')).toThrow(/permission/);
    expect(() => machine.assertAllowed('draft', 'published', 'admin')).toThrow(/Cannot move/);
  });
});

describe('stateMachine: scope and versions', () => {
  it('a document outside the scope is NOT_FOUND and is not touched', async () => {
    const other = await make({ tenant: 'B' });
    await expect(move(other, 'review', actor('admin'))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect((await Doc.findById(other._id)).version).toBe(0);
  });

  it('scope is optional: with none, any document can be found by id', async () => {
    const doc = await make({ tenant: 'B' });
    const result = await machine.transition({ id: doc._id, to: 'review', actor: actor('admin') });
    expect(result.status).toBe('review');
  });

  it('a stale expectedVersion returns CONFLICT with the current document in details', async () => {
    const doc = await make();
    await move(doc, 'review', actor('editor'));

    const err = await move(doc, 'published', actor('admin'), { expectedVersion: 0 }).catch(
      (e) => e,
    );
    expect(err.code).toBe('CONFLICT');
    expect(err.status).toBe(409);
    expect(err.details).toEqual({ id: String(doc._id), status: 'review', version: 1 });
    expect((await Doc.findById(doc._id)).status).toBe('review');
  });

  it('the version check comes BEFORE the transition check', async () => {
    const doc = await make({ status: 'archived' });
    // draft->published would be INVALID from "archived", but the stale version wins.
    const err = await move(doc, 'published', actor('admin'), { expectedVersion: 5 }).catch(
      (e) => e,
    );
    expect(err.code).toBe('CONFLICT');
  });

  it('a matching expectedVersion succeeds', async () => {
    const doc = await make();
    const result = await move(doc, 'review', actor('editor'), { expectedVersion: 0 });
    expect(result.version).toBe(1);
  });

  it('walks a path with an increasing version and a full history', async () => {
    const doc = await make();
    for (const to of ['review', 'published', 'archived']) await move(doc, to, actor('admin'));
    const saved = await Doc.findById(doc._id).lean();
    expect(saved.version).toBe(3);
    expect(saved.statusHistory.map((h) => h.status)).toEqual(['review', 'published', 'archived']);
  });

  it('writes `set` fields and `historyExtra` together with the move', async () => {
    const doc = await make({ status: 'review' });
    await move(doc, 'published', actor('admin'), {
      set: { publishedBy: 'admin-1' },
      historyExtra: { reason: 'launch' },
    });
    const saved = await Doc.findById(doc._id).lean();
    expect(saved.publishedBy).toBe('admin-1');
    expect(saved.statusHistory[0]).toMatchObject({ status: 'published', reason: 'launch' });
  });

  it('`set` can never overwrite the status itself', async () => {
    const doc = await make();
    await move(doc, 'review', actor('editor'), { set: { status: 'archived' } });
    expect((await Doc.findById(doc._id)).status).toBe('review');
  });
});

describe('stateMachine: concurrency', () => {
  const settle = (doc, who, to, extra) =>
    move(doc, to, who, extra).then(
      (value) => ({ ok: true, value }),
      (error) => ({ ok: false, error }),
    );

  it('two admins with the same version: exactly one succeeds, the other gets CONFLICT (x10)', async () => {
    for (let i = 0; i < 10; i++) {
      const doc = await make({ status: 'review' });
      const results = await Promise.all(
        ['a1', 'a2'].map((id) =>
          settle(doc, actor('admin', id), 'published', { expectedVersion: 0 }),
        ),
      );
      expect(
        results.filter((r) => r.ok),
        `iteration ${i}`,
      ).toHaveLength(1);
      expect(results.find((r) => !r.ok).error.code).toBe('CONFLICT');
      expect((await Doc.findById(doc._id)).version).toBe(1);
    }
  });

  it('same move without a version: one wins, the loser gets INVALID_TRANSITION (x10)', async () => {
    for (let i = 0; i < 10; i++) {
      const doc = await make({ status: 'review' });
      const results = await Promise.all(
        ['a1', 'a2'].map((id) => settle(doc, actor('admin', id), 'published')),
      );
      expect(
        results.filter((r) => r.ok),
        `iteration ${i}`,
      ).toHaveLength(1);
      expect(results.find((r) => !r.ok).error.code).toBe('INVALID_TRANSITION');
      expect((await Doc.findById(doc._id)).version).toBe(1);
    }
  });

  it('two different moves on one document: exactly one wins and state stays consistent (x20)', async () => {
    for (let i = 0; i < 20; i++) {
      const doc = await make({ status: 'draft' });
      // editor: draft->review vs admin: draft->archived. Both are valid alone, never together.
      const [toReview, toArchived] = await Promise.all([
        settle(doc, actor('editor'), 'review'),
        settle(doc, actor('admin'), 'archived'),
      ]);
      expect(toReview.ok !== toArchived.ok, `iteration ${i}: exactly one must win`).toBe(true);
      const loser = toReview.ok ? toArchived : toReview;
      expect(loser.error.code).toBe('INVALID_TRANSITION');

      const saved = await Doc.findById(doc._id).lean();
      const finalStatus = toReview.ok ? 'review' : 'archived';
      expect(saved.status).toBe(finalStatus);
      expect(saved.version).toBe(1);
      expect(saved.statusHistory.map((h) => h.status)).toEqual([finalStatus]);
    }
  });

  it('gives up with CONFLICT after 3 lost writes, and never writes a partial update', async () => {
    const doc = await make({ status: 'review' });
    const spy = vi.spyOn(Doc, 'findOneAndUpdate').mockReturnValue({ lean: async () => null });
    try {
      const err = await move(doc, 'published', actor('admin')).catch((e) => e);
      expect(err.code).toBe('CONFLICT');
      expect(spy).toHaveBeenCalledTimes(3);
    } finally {
      spy.mockRestore();
    }
    const saved = await Doc.findById(doc._id).lean();
    expect([saved.status, saved.version, saved.statusHistory.length]).toEqual(['review', 0, 0]);
  });
});

describe('afterMove hook', () => {
  const calls = [];
  const hooked = createStateMachine({
    table: TABLE,
    model: Doc,
    toDto: (d) => ({ id: String(d._id), status: d.status, version: d.version }),
    notFound: () => new AppError('NOT_FOUND', 'Doc not found'),
    afterMove: async (info) => {
      calls.push(info);
    },
  });
  const hmove = (doc, to, who, extra = {}) =>
    hooked.transition({ id: doc._id, to, actor: who, scope: { tenant: 'A' }, ...extra });

  beforeEach(() => {
    calls.length = 0;
  });

  it('runs once after a successful move, with the status BEFORE the move and the updated document', async () => {
    const doc = await make({ status: 'draft' });
    await hmove(doc, 'review', actor('editor'));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ from: 'draft', to: 'review', actor: actor('editor') });
    expect(calls[0].updated.status).toBe('review');
    expect(calls[0].updated.version).toBe(1);
  });

  it('never runs for a refused move, a missing document or a stale version', async () => {
    const doc = await make({ status: 'draft' });
    await hmove(doc, 'published', actor('admin')).catch(() => {}); // invalid
    await hmove(doc, 'archived', actor('viewer')).catch(() => {}); // forbidden
    await hmove(doc, 'review', actor('editor'), { expectedVersion: 5 }).catch(() => {}); // stale
    await hooked
      .transition({
        id: new mongoose.Types.ObjectId(),
        to: 'review',
        actor: actor('editor'),
        scope: { tenant: 'A' },
      })
      .catch(() => {});
    expect(calls).toHaveLength(0);
  });

  it('a machine without the hook behaves exactly as before', async () => {
    const doc = await make({ status: 'draft' });
    await expect(move(doc, 'review', actor('editor'))).resolves.toMatchObject({ status: 'review' });
  });
});
