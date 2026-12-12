import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { Lead, MAX_WON_VALUE_PAISE } from '../src/models/Lead.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { api as makeApi, buildWorld } from './helpers/world.js';

const app = createApp();
const api = makeApi(app);
let w;

beforeAll(async () => {
  await startDb();
  await Lead.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  w = await buildWorld();
});

const STATUSES = ['new', 'contacted', 'qualified', 'visit', 'negotiation', 'won', 'lost'];
let n = 0;
const mk = (status = 'new', over = {}) => {
  n += 1;
  return Lead.create({
    agencyId: w.agencyA._id,
    businessId: w.a1._id,
    source: 'manual',
    contact: { name: `Pipeline ${n}`, phone: `+9198761${String(10000 + n)}` },
    status,
    version: 3,
    statusHistory: [{ status: 'new', at: new Date(Date.now() - 3600_000), by: null }],
    ...over,
  });
};
const move = (actor, lead, body) => api('post', `/leads/${lead._id}/transition`, actor, body);
const bodyFor = (to, version = 3) =>
  to === 'lost'
    ? { to, expectedVersion: version, lostReason: 'budget' }
    : { to, expectedVersion: version };
const stored = (lead) => Lead.findById(lead._id).lean();

// ---- the full matrix, written out by hand --------------------------------------------------------
// This is NOT derived from LEAD_TRANSITIONS: if the table or the engine drifts, this fails.
// One row per FROM status, one column per TO status, in this order:
//            new  contacted  qualified  visit  negotiation  won  lost
// Y = the move happens (200). - = refused with 409 INVALID_TRANSITION and nothing changes.
// Staff, owner and admin are identical except for reopening a lost lead (lost -> contacted),
// which only owner and admin may do. A refused staff reopen is a 409, not a 403, because the
// engine answers 403 only when a role can never reach the target status from anywhere
// (staff can reach "contacted" from "new").
const GRID = {
  business_staff: {
    new: '-Y----Y',
    contacted: '--Y---Y',
    qualified: '---YY-Y',
    visit: '----YYY',
    negotiation: '-----YY',
    won: '-------',
    lost: '-------',
  },
  business_owner: {
    new: '-Y----Y',
    contacted: '--Y---Y',
    qualified: '---YY-Y',
    visit: '----YYY',
    negotiation: '-----YY',
    won: '-------',
    lost: '-Y-----',
  },
  agency_admin: {
    new: '-Y----Y',
    contacted: '--Y---Y',
    qualified: '---YY-Y',
    visit: '----YYY',
    negotiation: '-----YY',
    won: '-------',
    lost: '-Y-----',
  },
};
const ACTORS = { business_staff: 'staffA1', business_owner: 'ownerA1', agency_admin: 'adminA' };

describe('the lead pipeline: full 7 x 7 x 3 matrix', () => {
  it('the grid itself is 3 roles x 7 rows x 7 columns', () => {
    expect(Object.keys(GRID)).toHaveLength(3);
    for (const rows of Object.values(GRID)) {
      expect(Object.keys(rows)).toEqual(STATUSES);
      for (const row of Object.values(rows)) expect(row).toHaveLength(7);
    }
  });

  for (const [role, rows] of Object.entries(GRID)) {
    for (const from of STATUSES) {
      for (const [col, to] of STATUSES.entries()) {
        const allowed = rows[from][col] === 'Y';
        it(`${role}: ${from} -> ${to} is ${allowed ? 'allowed' : 'refused (409 INVALID_TRANSITION)'}`, async () => {
          const lead = await mk(from);
          const res = await move(w[ACTORS[role]], lead, bodyFor(to));
          const after = await stored(lead);
          if (allowed) {
            expect(res.status).toBe(200);
            expect(res.body.lead).toMatchObject({ status: to, version: 4 });
            expect(after).toMatchObject({ status: to, version: 4 });
            expect(after.statusHistory).toHaveLength(2);
            expect(after.statusHistory.at(-1)).toMatchObject({ status: to });
          } else {
            expect(res.status).toBe(409);
            expect(res.body.error.code).toBe('INVALID_TRANSITION');
            expect(after).toMatchObject({ status: from, version: 3 });
            expect(after.statusHistory).toHaveLength(1);
            expect(after.firstResponseAt).toBeNull();
          }
        });
      }
    }
  }

  it('counts: 12 moves for staff, 13 for owner and for admin (out of 49 each)', () => {
    const count = (rows) => Object.values(rows).join('').split('Y').length - 1;
    expect([GRID.business_staff, GRID.business_owner, GRID.agency_admin].map(count)).toEqual([
      12, 13, 13,
    ]);
  });
});

describe('versions and conflicts', () => {
  it('expectedVersion is required (400)', async () => {
    const lead = await mk('new');
    const res = await move(w.staffA1, lead, { to: 'contacted' });
    expect(res.status).toBe(400);
    expect((await stored(lead)).status).toBe('new');
  });

  it.each([[-1], [1.5], ['3'], [null]])('expectedVersion %j is rejected (400)', async (v) => {
    const lead = await mk('new');
    expect((await move(w.staffA1, lead, { to: 'contacted', expectedVersion: v })).status).toBe(400);
  });

  it('a stale version is 409 CONFLICT carrying the CURRENT lead (same shape as GET)', async () => {
    const lead = await mk('contacted', { version: 7 });
    const res = await move(w.staffA1, lead, bodyFor('qualified', 6));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    const details = res.body.error.details;
    expect(details).toMatchObject({ id: String(lead._id), status: 'contacted', version: 7 });
    const get = await api('get', `/leads/${lead._id}`, w.staffA1);
    expect(Object.keys(details).sort()).toEqual(Object.keys(get.body.lead).sort());
    expect(await stored(lead)).toMatchObject({ status: 'contacted', version: 7 });
  });

  it('the version is checked BEFORE the transition: a stale client gets CONFLICT even for a move that is now invalid', async () => {
    const lead = await mk('won', { version: 9 });
    const res = await move(w.staffA1, lead, bodyFor('contacted', 2));
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('a future version is a conflict too', async () => {
    const lead = await mk('new');
    expect((await move(w.staffA1, lead, bodyFor('contacted', 4))).status).toBe(409);
  });

  it('every successful move bumps the version by exactly one', async () => {
    const lead = await mk('new', { version: 0 });
    let version = 0;
    for (const to of ['contacted', 'qualified', 'visit', 'negotiation']) {
      const res = await move(w.staffA1, lead, bodyFor(to, version));
      expect(res.status).toBe(200);
      version += 1;
      expect(res.body.lead.version).toBe(version);
    }
    expect((await stored(lead)).statusHistory.map((h) => h.status)).toEqual([
      'new',
      'contacted',
      'qualified',
      'visit',
      'negotiation',
    ]);
  });

  it('a staff user walks a lead new -> contacted -> qualified -> visit -> won; history records who and when', async () => {
    const lead = await mk('new', { version: 0 });
    let version = 0;
    for (const to of ['contacted', 'qualified', 'visit', 'won']) {
      expect((await move(w.staffA1, lead, bodyFor(to, version))).status).toBe(200);
      version += 1;
    }
    const after = await stored(lead);
    expect(after).toMatchObject({ status: 'won', version: 4 });
    const added = after.statusHistory.slice(1);
    expect(added.every((h) => String(h.by) === String(w.staffA1.user._id))).toBe(true);
    const times = after.statusHistory.map((h) => h.at.getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect((await move(w.staffA1, lead, bodyFor('contacted', 4))).status).toBe(409); // won is terminal
  });
});

describe('lost and won details', () => {
  it('lost requires a lostReason (400), which is stored on the history entry', async () => {
    const lead = await mk('contacted');
    expect((await move(w.staffA1, lead, { to: 'lost', expectedVersion: 3 })).status).toBe(400);
    expect(
      (await move(w.staffA1, lead, { to: 'lost', expectedVersion: 3, lostReason: 'because' }))
        .status,
    ).toBe(400);
    expect((await stored(lead)).status).toBe('contacted');
    const ok = await move(w.staffA1, lead, {
      to: 'lost',
      expectedVersion: 3,
      lostReason: 'bought_elsewhere',
    });
    expect(ok.status).toBe(200);
    expect((await stored(lead)).statusHistory.at(-1)).toMatchObject({
      status: 'lost',
      lostReason: 'bought_elsewhere',
    });
    expect(ok.body.lead.statusHistory.at(-1)).toMatchObject({ lostReason: 'bought_elsewhere' });
  });

  it.each(['not_interested', 'budget', 'bought_elsewhere', 'unreachable', 'spam', 'other'])(
    'accepts the reason %s',
    async (lostReason) => {
      const lead = await mk('new');
      expect(
        (await move(w.ownerA1, lead, { to: 'lost', expectedVersion: 3, lostReason })).status,
      ).toBe(200);
    },
  );

  it('a reason on a non-lost move is rejected', async () => {
    const lead = await mk('new');
    expect(
      (await move(w.staffA1, lead, { to: 'contacted', expectedVersion: 3, lostReason: 'budget' }))
        .status,
    ).toBe(400);
  });

  it('won accepts an optional value in paise (stored on the lead and its history entry)', async () => {
    const withValue = await mk('visit');
    const res = await move(w.staffA1, withValue, {
      to: 'won',
      expectedVersion: 3,
      wonValuePaise: 5_500_000_00,
    });
    expect(res.status).toBe(200);
    expect(res.body.lead.wonValuePaise).toBe(550_000_000);
    expect((await stored(withValue)).statusHistory.at(-1)).toMatchObject({
      status: 'won',
      wonValuePaise: 550_000_000,
    });

    const without = await mk('visit');
    const res2 = await move(w.staffA1, without, bodyFor('won'));
    expect(res2.status).toBe(200);
    expect(res2.body.lead.wonValuePaise).toBeNull();
  });

  it('accepts 0 and the maximum, rejects negative, fractional, too large and non-numbers', async () => {
    for (const ok of [0, MAX_WON_VALUE_PAISE]) {
      const lead = await mk('visit');
      expect(
        (await move(w.staffA1, lead, { to: 'won', expectedVersion: 3, wonValuePaise: ok })).status,
        String(ok),
      ).toBe(200);
    }
    for (const bad of [-1, 10.5, MAX_WON_VALUE_PAISE + 1, '100', null, 1e21]) {
      const lead = await mk('visit');
      const res = await move(w.staffA1, lead, {
        to: 'won',
        expectedVersion: 3,
        wonValuePaise: bad,
      });
      expect(res.status, String(bad)).toBe(400);
      expect((await stored(lead)).status).toBe('visit');
    }
  });

  it('a value on a move that is not "won" is rejected', async () => {
    const lead = await mk('visit');
    expect(
      (await move(w.staffA1, lead, { to: 'negotiation', expectedVersion: 3, wonValuePaise: 100 }))
        .status,
    ).toBe(400);
  });

  it('reopening a lost lead: owner and admin can, staff cannot; the earlier reason stays in the history', async () => {
    const lead = await mk('lost', {
      statusHistory: [
        { status: 'new', at: new Date(Date.now() - 7200_000), by: null },
        { status: 'lost', at: new Date(Date.now() - 3600_000), by: null, lostReason: 'budget' },
      ],
    });
    expect((await move(w.staffA1, lead, bodyFor('contacted'))).status).toBe(409);
    expect((await stored(lead)).status).toBe('lost');
    const ok = await move(w.ownerA1, lead, bodyFor('contacted'));
    expect(ok.status).toBe(200);
    const history = (await stored(lead)).statusHistory;
    expect(history.map((h) => h.status)).toEqual(['new', 'lost', 'contacted']);
    expect(history[1].lostReason).toBe('budget');
    const another = await mk('lost');
    expect((await move(w.adminA, another, bodyFor('contacted'))).status).toBe(200);
  });

  it('rejects unknown body keys, an unknown status and attempts to set scope or timing fields', async () => {
    const lead = await mk('new');
    for (const extra of [
      { status: 'won' },
      { version: 9 },
      { firstResponseAt: new Date() },
      { agencyId: 'a'.repeat(24) },
      { by: 'x' },
    ]) {
      expect((await move(w.staffA1, lead, { ...bodyFor('contacted'), ...extra })).status).toBe(400);
    }
    expect((await move(w.staffA1, lead, { to: 'archived', expectedVersion: 3 })).status).toBe(400);
    expect((await stored(lead)).status).toBe('new');
  });
});

describe('firstResponseAt and the pipeline (PRD 9.6)', () => {
  it('the first move out of new (to anything but lost) sets it, to the history entry time, once', async () => {
    const lead = await mk('new', { version: 0 });
    const res = await move(w.staffA1, lead, bodyFor('contacted', 0));
    const after = await stored(lead);
    expect(after.firstResponseAt).not.toBeNull();
    expect(after.firstResponseAt.getTime()).toBe(after.statusHistory.at(-1).at.getTime());
    expect(res.body.lead.firstResponseAt).not.toBeNull();
    const first = after.firstResponseAt.getTime();
    await move(w.staffA1, lead, bodyFor('qualified', 1));
    expect((await stored(lead)).firstResponseAt.getTime()).toBe(first);
  });

  it('moving to lost is not a response, and reopening later does not count as "out of new" either', async () => {
    const lead = await mk('new', { version: 0 });
    await move(w.staffA1, lead, bodyFor('lost', 0));
    expect((await stored(lead)).firstResponseAt).toBeNull();
    await move(w.ownerA1, lead, bodyFor('contacted', 1)); // reopen: from lost, not from new
    expect((await stored(lead)).firstResponseAt).toBeNull();
  });

  it('a call logged earlier keeps its time; the later move out of new does not overwrite it', async () => {
    const lead = await mk('new', { version: 0 });
    const call = await api('post', `/leads/${lead._id}/notes`, w.staffA1, {
      type: 'call',
      text: 'rang them',
    });
    const first = call.body.lead.firstResponseAt;
    await new Promise((r) => setTimeout(r, 15));
    await move(w.staffA1, lead, bodyFor('contacted', 0));
    expect((await stored(lead)).firstResponseAt.toISOString()).toBe(first);
  });

  it('a move out of new keeps its time; a call logged afterwards does not overwrite it', async () => {
    const lead = await mk('new', { version: 0 });
    await move(w.staffA1, lead, bodyFor('contacted', 0));
    const first = (await stored(lead)).firstResponseAt.toISOString();
    await new Promise((r) => setTimeout(r, 15));
    await api('post', `/leads/${lead._id}/notes`, w.staffA1, { type: 'call', text: 'rang them' });
    expect((await stored(lead)).firstResponseAt.toISOString()).toBe(first);
  });

  it('a move out of new RACING a call log sets firstResponseAt exactly once (12 rounds)', async () => {
    for (let round = 0; round < 12; round++) {
      const lead = await mk('new', { version: 0 });
      const [moved, called] = await Promise.all([
        move(w.staffA1, lead, bodyFor('contacted', 0)),
        api('post', `/leads/${lead._id}/notes`, w.ownerA1, { type: 'call', text: `race ${round}` }),
      ]);
      expect([moved.status, called.status], `round ${round}`).toEqual([200, 201]);
      const after = await stored(lead);
      expect(after.status).toBe('contacted');
      expect(after.notes).toHaveLength(1);
      expect(after.firstResponseAt, `round ${round}`).not.toBeNull();
      const candidates = [after.notes[0].at.getTime(), after.statusHistory.at(-1).at.getTime()];
      expect(candidates).toContain(after.firstResponseAt.getTime());
      // and nothing later can move it
      const settled = after.firstResponseAt.getTime();
      await api('post', `/leads/${lead._id}/notes`, w.staffA1, { type: 'call', text: 'again' });
      expect((await stored(lead)).firstResponseAt.getTime()).toBe(settled);
    }
  });

  it('a move to lost racing a call log: the call alone sets it (12 rounds)', async () => {
    for (let round = 0; round < 12; round++) {
      const lead = await mk('new', { version: 0 });
      await Promise.all([
        move(w.staffA1, lead, bodyFor('lost', 0)),
        api('post', `/leads/${lead._id}/notes`, w.ownerA1, { type: 'call', text: 'race' }),
      ]);
      const after = await stored(lead);
      expect(after.status).toBe('lost');
      expect(after.firstResponseAt.getTime()).toBe(after.notes[0].at.getTime());
    }
  });
});

describe('concurrent transitions', () => {
  it('two moves from the same version: exactly one wins, the other is a 409 CONFLICT (12 rounds)', async () => {
    for (let round = 0; round < 12; round++) {
      const lead = await mk('new', { version: 3 });
      const [a, b] = await Promise.all([
        move(w.staffA1, lead, bodyFor('contacted', 3)),
        move(w.ownerA1, lead, bodyFor('lost', 3)),
      ]);
      expect([a.status, b.status].sort(), `round ${round}`).toEqual([200, 409]);
      const loser = a.status === 409 ? a : b;
      expect(loser.body.error.code).toBe('CONFLICT');
      const after = await stored(lead);
      expect(after.version).toBe(4);
      expect(after.statusHistory).toHaveLength(2);
      expect(['contacted', 'lost']).toContain(after.status);
      // the loser's refusal carries the winner's result
      expect(loser.body.error.details.status).toBe(after.status);
      // first response only if the winner was the move to "contacted"
      expect(after.firstResponseAt !== null).toBe(after.status === 'contacted');
    }
  });

  it('five identical moves at once: one 200, four 409; the lead moves exactly one step (10 rounds)', async () => {
    for (let round = 0; round < 10; round++) {
      const lead = await mk('contacted', { version: 3 });
      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          move([w.staffA1, w.ownerA1, w.adminA][i % 3], lead, bodyFor('qualified', 3)),
        ),
      );
      expect(results.map((r) => r.status).sort(), `round ${round}`).toEqual([
        200, 409, 409, 409, 409,
      ]);
      const after = await stored(lead);
      expect([after.status, after.version, after.statusHistory.length]).toEqual([
        'qualified',
        4,
        2,
      ]);
    }
  });

  it('racing moves with no version in common (different expected versions) never corrupt the history', async () => {
    const lead = await mk('qualified', { version: 3 });
    await Promise.all([
      move(w.staffA1, lead, bodyFor('visit', 3)),
      move(w.staffA1, lead, bodyFor('negotiation', 3)),
      move(w.staffA1, lead, bodyFor('lost', 3)),
    ]);
    const after = await stored(lead);
    expect(after.version).toBe(4);
    expect(after.statusHistory).toHaveLength(2);
    expect(after.statusHistory.at(-1).status).toBe(after.status);
  });
});

describe('who and where', () => {
  it('another tenant gets 404 identical to a missing lead; staff in the own business work normally', async () => {
    const lead = await mk('new');
    const missing = await move(
      w.ownerA1,
      { _id: new mongoose.Types.ObjectId() },
      bodyFor('contacted'),
    );
    for (const outsider of [w.ownerA2, w.ownerB1, w.adminB]) {
      const res = await move(outsider, lead, bodyFor('contacted'));
      expect(res.status).toBe(404);
      expect(res.body).toEqual(missing.body);
    }
    expect((await stored(lead)).status).toBe('new');
    expect((await move(w.staffA1, lead, bodyFor('contacted'))).status).toBe(200);
  });

  it('needs a login', async () => {
    const lead = await mk('new');
    expect((await move(undefined, lead, bodyFor('contacted'))).status).toBe(401);
  });
});
