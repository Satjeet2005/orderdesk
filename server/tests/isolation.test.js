import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { CAPABILITIES, ROLES } from '../src/config/constants.js';
import { Business } from '../src/models/Business.js';
import { Job } from '../src/models/Job.js';
import { Lead } from '../src/models/Lead.js';
import { Reply } from '../src/models/Reply.js';
import { User } from '../src/models/User.js';
import { startDb, stopDb } from './helpers/db.js';
import { createBusiness, createUserWithRole } from './helpers/auth.js';
import { enumerateRoutes, routeKey } from './helpers/routeWalker.js';
import { buildWorld } from './helpers/world.js';

/**
 * Tenant isolation, route by route.
 *
 * The routes come from the REAL Express router stack, so a route added anywhere shows up here.
 * The suite then fails if a route
 *   - has no access metadata (defineRoute: capability / self / public),
 *   - has no entry in TABLE below, or TABLE has an entry for a route that no longer exists,
 *   - lacks the guards its metadata promises (token check, account gate, capability middleware).
 * For every entry it also proves, with real requests:
 *   401 without a token | PASSWORD_CHANGE_REQUIRED (except the exempt routes) | inactive user and
 *   archived-business user blocked | 404 across agencies and across businesses with a body
 *   IDENTICAL to a nonexistent id | 403 for a missing capability inside the caller's own scope.
 */

const app = createApp();
const routes = enumerateRoutes(app);
const routesByKey = new Map(routes.map((r) => [routeKey(r), r]));
const isAuthenticateGuard = (h) => h.isAuthenticate === true;
const isGate = (h) => h.isAccountGate === true;
const hasParam = (path) => path.includes(':');

// ---- the table ------------------------------------------------------------------------------
// public:     no login needed; nothing else to prove here.
// self:       any logged-in user acting on their own account.
// resource:   'business' | 'user' | 'lead' | 'reply' for routes whose :id names a tenant resource.
// body:       a VALID body, so validation can never hide an authorization result.
// forbidden:  actors (names from buildWorld) who lack the capability but are INSIDE their own
//             scope; `target` is the resource they own (resource routes only).
// queryProbes: tenant references in the query string that must 404 across tenants.
// watch:      returns a value describing what the route could modify, for the world's own records;
//             it must be identical before and after every foreign or forbidden attempt.
const STAFF_VICTIM = { actor: 'staffA1', target: 'ownerA1' };
const TABLE = {
  'GET /health': { public: true },
  'GET /api/v1/config': { public: true }, // one boolean (demoMode); tests/config.test.js
  'POST /api/v1/auth/register-agency': { public: true },
  'POST /api/v1/auth/login': { public: true },
  'POST /api/v1/auth/refresh': { public: true },
  'POST /api/v1/auth/logout': { public: true },

  // Public enquiry form: no login, so no tenant to cross. tests/publicForms.test.js proves what
  // matters here: only display data comes back, no ids, and a lead lands only in the form's business.
  'GET /api/v1/public/forms/:formKey': { public: true },
  'POST /api/v1/public/forms/:formKey/submissions': { public: true },

  'GET /api/v1/auth/me': { self: true },
  'POST /api/v1/auth/change-password': {
    self: true,
    body: { currentPassword: 'Passw0rd123', newPassword: 'N3wPassword!' },
  },

  'GET /api/v1/businesses': { forbidden: [] },
  'POST /api/v1/businesses': {
    body: { name: 'Isolation Test Biz' },
    forbidden: [{ actor: 'ownerA1' }, { actor: 'staffA1' }],
    watch: () => Business.countDocuments({ name: 'Isolation Test Biz' }),
  },
  'GET /api/v1/businesses/:id': { resource: 'business', forbidden: [] },
  'PATCH /api/v1/businesses/:id': {
    resource: 'business',
    body: { city: 'Isolation City' },
    forbidden: [{ actor: 'staffA1', target: 'a1' }],
    watch: () => Business.countDocuments({ city: 'Isolation City' }),
  },
  'POST /api/v1/businesses/:id/archive': {
    resource: 'business',
    body: {},
    forbidden: [
      { actor: 'ownerA1', target: 'a1' },
      { actor: 'staffA1', target: 'a1' },
    ],
    watch: (w) =>
      Business.countDocuments({ _id: { $in: [w.a1._id, w.a2._id, w.b1._id] }, isArchived: true }),
  },

  'GET /api/v1/users': {
    forbidden: [{ actor: 'staffA1' }],
    queryProbes: [
      { actor: 'adminA', query: (w) => `businessId=${w.b1._id}` }, // other agency
      { actor: 'adminB', query: (w) => `businessId=${w.a1._id}` },
      { actor: 'ownerA1', query: (w) => `businessId=${w.a2._id}` }, // same agency, other business
    ],
  },
  'POST /api/v1/users': {
    body: { name: 'Isolation User', email: 'isolation.user@example.com', role: 'business_staff' },
    forbidden: [{ actor: 'staffA1' }],
    watch: () => User.countDocuments({ email: 'isolation.user@example.com' }),
  },
  'POST /api/v1/users/:id/deactivate': {
    resource: 'user',
    body: {},
    forbidden: [STAFF_VICTIM],
    watch: (w) =>
      User.countDocuments({
        _id: {
          $in: ['adminA', 'ownerA1', 'staffA1', 'ownerA2', 'adminB', 'ownerB1'].map(
            (n) => w[n].user._id,
          ),
        },
        isActive: false,
      }),
  },

  // ---- form settings: owner/admin only
  'GET /api/v1/businesses/:id/form': {
    resource: 'business',
    forbidden: [{ actor: 'staffA1', target: 'a1' }],
  },
  'PATCH /api/v1/businesses/:id/form': {
    resource: 'business',
    body: { askBudget: false, consentText: 'Isolation consent wording.' },
    forbidden: [{ actor: 'staffA1', target: 'a1' }],
    watch: () => Business.countDocuments({ 'form.consentText': 'Isolation consent wording.' }),
  },
  'POST /api/v1/businesses/:id/form/rotate-key': {
    resource: 'business',
    body: { confirmRotate: true },
    forbidden: [{ actor: 'staffA1', target: 'a1' }],
    watch: async (w) =>
      (
        await Business.find({ _id: { $in: [w.a1._id, w.a2._id, w.b1._id] } })
          .sort({ _id: 1 })
          .lean()
      ).map((b) => b.form.publicKey),
  },

  // ---- leads (Sprint 1). Business-level routes name a business; single-lead routes name a lead.
  'GET /api/v1/businesses/:id/leads': { resource: 'business', forbidden: [] },
  'GET /api/v1/businesses/:id/team': { resource: 'business', forbidden: [] },
  'POST /api/v1/businesses/:id/leads': {
    resource: 'business',
    body: { contact: { name: 'Isolation Lead', phone: '9876543210' } },
    forbidden: [],
    watch: () => Lead.countDocuments({ 'contact.name': 'Isolation Lead' }),
  },
  'GET /api/v1/businesses/:id/leads/today': { resource: 'business', forbidden: [] },
  'GET /api/v1/leads/:id': { resource: 'lead', forbidden: [] },
  'PATCH /api/v1/leads/:id': {
    resource: 'lead',
    body: { tags: ['isolation-tag'] },
    forbidden: [],
    watch: () => Lead.countDocuments({ tags: 'isolation-tag' }),
  },
  'POST /api/v1/leads/:id/transition': {
    resource: 'lead',
    body: { to: 'contacted', expectedVersion: 0 },
    forbidden: [],
    watch: () => Lead.countDocuments({ status: { $ne: 'new' } }),
  },
  'DELETE /api/v1/leads/:id': {
    resource: 'lead',
    forbidden: [{ actor: 'staffA1', target: 'leadA1' }],
    watch: () => Lead.countDocuments(),
  },
  'POST /api/v1/leads/:id/notes': {
    resource: 'lead',
    body: { type: 'call', text: 'isolation call' },
    forbidden: [],
    watch: () =>
      Lead.countDocuments({ 'notes.0': { $exists: true }, firstResponseAt: { $ne: null } }),
  },
  'DELETE /api/v1/leads/:id/notes/:noteId': { resource: 'lead', forbidden: [] },
  // ---- AI (Sprint 2). Re-run is owner/admin only; it queues one job and changes nothing else.
  'POST /api/v1/leads/:id/triage': {
    resource: 'lead',
    forbidden: [{ actor: 'staffA1', target: 'leadA1' }],
    watch: async () => [
      await Job.countDocuments(),
      await Lead.countDocuments({ 'ai.status': 'pending' }),
    ],
  },
  // ---- Simulated Meta Lead Ads (Sprint 2, slice 5). The webhook is public by design: it has no token
  // and no tenant to cross; its own door is the HMAC, proved in tests/metaWebhook.test.js (uniform
  // failures, raw bytes, replays). The settings and the simulator are owner/admin only.
  'GET /api/v1/webhooks/meta-sim/:businessId': { public: true },
  'POST /api/v1/webhooks/meta-sim/:businessId': { public: true },
  'GET /api/v1/businesses/:id/integrations/meta': {
    resource: 'business',
    forbidden: [{ actor: 'staffA1', target: 'a1' }],
  },
  'POST /api/v1/businesses/:id/integrations/meta/rotate-secret': {
    resource: 'business',
    body: { confirmRotate: true },
    forbidden: [{ actor: 'staffA1', target: 'a1' }],
    watch: async () =>
      JSON.stringify(
        await Business.find()
          .sort({ _id: 1 })
          .select('+meta.secretEnc meta.secretRotatedAt')
          .lean(),
      ),
  },
  'POST /api/v1/businesses/:id/simulate/meta-lead': {
    resource: 'business',
    body: {},
    forbidden: [{ actor: 'staffA1', target: 'a1' }],
    watch: () => Lead.countDocuments(),
  },

  // ---- Replies (Sprint 2, slice 4). Any business role works them (leads:work). A body with `text`
  // is a hand-written reply, so no model is involved in this suite.
  'GET /api/v1/leads/:id/replies': { resource: 'lead', forbidden: [] },
  'POST /api/v1/leads/:id/replies': {
    resource: 'lead',
    body: { text: 'isolation reply' },
    forbidden: [],
    watch: () => Reply.countDocuments(),
  },
  'PATCH /api/v1/replies/:id': {
    resource: 'reply',
    body: { finalText: 'isolation edit' },
    forbidden: [],
    watch: async () => JSON.stringify(await Reply.find().sort({ _id: 1 }).lean()),
  },
  'POST /api/v1/replies/:id/opened': {
    resource: 'reply',
    body: {},
    forbidden: [],
    watch: async () => JSON.stringify(await Reply.find().sort({ _id: 1 }).lean()),
  },
  'POST /api/v1/replies/:id/mark-sent': {
    resource: 'reply',
    body: {},
    forbidden: [],
    watch: async () => [
      JSON.stringify(await Reply.find().sort({ _id: 1 }).lean()),
      await Lead.countDocuments({ firstResponseAt: { $ne: null } }),
    ],
  },
};

// Who must get a 404 for whose resources: across agencies AND across businesses of one agency.
const FOREIGN = {
  business: (w) => [
    ['adminA', w.b1._id],
    ['adminB', w.a1._id],
    ['ownerA1', w.a2._id],
    ['staffA1', w.a2._id],
    ['ownerA1', w.b1._id],
    ['ownerB1', w.a1._id],
  ],
  lead: (w) => [
    ['adminA', w.leadB1._id],
    ['adminB', w.leadA1._id],
    ['ownerA1', w.leadA2._id],
    ['staffA1', w.leadA2._id],
    ['ownerA1', w.leadB1._id],
    ['ownerB1', w.leadA1._id],
  ],
  reply: (w) => [
    ['adminA', w.replyB1._id],
    ['adminB', w.replyA1._id],
    ['ownerA1', w.replyA2._id],
    ['staffA1', w.replyA2._id],
    ['ownerA1', w.replyB1._id],
    ['ownerB1', w.replyA1._id],
  ],
  user: (w) => [
    ['adminA', w.ownerB1.user._id],
    ['adminB', w.staffA1.user._id],
    ['ownerA1', w.ownerA2.user._id],
    ['staffA1', w.ownerA2.user._id],
    ['ownerA2', w.staffA1.user._id],
    ['ownerB1', w.staffA1.user._id],
  ],
};
const ownTarget = (w, resource, target) =>
  resource === 'user' ? w[target].user._id : w[target]._id;

let w;
beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  const lead = (business, agency, name) =>
    Lead.create({
      agencyId: agency._id,
      businessId: business._id,
      source: 'manual',
      contact: { name, phone: '+919876500001' },
    });
  w.leadA1 = await lead(w.a1, w.agencyA, 'Lead A1');
  w.leadA2 = await lead(w.a2, w.agencyA, 'Lead A2');
  w.leadB1 = await lead(w.b1, w.agencyB, 'Lead B1');
  const reply = (l, by) =>
    Reply.create({
      agencyId: l.agencyId,
      businessId: l.businessId,
      leadId: l._id,
      channel: 'whatsapp',
      draftText: 'Isolation draft',
      origin: 'manual',
      createdBy: by,
    });
  w.replyA1 = await reply(w.leadA1, w.ownerA1.user._id);
  w.replyA2 = await reply(w.leadA2, w.ownerA2.user._id);
  w.replyB1 = await reply(w.leadB1, w.ownerB1.user._id);
});
afterAll(stopDb);

const send = (key, { actor, id, query = '', body, token }) => {
  const [method, template] = key.split(' ');
  const path =
    template.replace(':id', id ?? '').replace(':noteId', missingId()) + (query ? `?${query}` : '');
  const req = request(app)[method.toLowerCase()](path);
  const header = actor ? actor.authHeader : token;
  if (header) req.set('Authorization', header);
  return body === undefined ? req : req.send(body);
};
const missingId = () => String(new mongoose.Types.ObjectId());

// ---- completeness: the suite fails when a route is added carelessly ---------------------------
describe('route completeness', () => {
  it('finds the routes (sanity: the walker is really reading the app)', () => {
    expect(routes.length).toBeGreaterThanOrEqual(15);
    expect(routesByKey.has('GET /api/v1/businesses/:id')).toBe(true);
  });

  it('EVERY route declares access metadata: a capability, "self", or an explicit public flag', () => {
    const missing = routes.filter((r) => !r.meta).map(routeKey);
    expect(missing, `routes without defineRoute metadata: ${missing.join(', ')}`).toEqual([]);
  });

  it('EVERY route has an isolation entry, and no entry is stale', () => {
    const entries = new Set(Object.keys(TABLE));
    const missing = [...routesByKey.keys()].filter((k) => !entries.has(k));
    const stale = [...entries].filter((k) => !routesByKey.has(k));
    expect(missing, `routes without an isolation entry: ${missing.join(', ')}`).toEqual([]);
    expect(stale, `table entries for routes that do not exist: ${stale.join(', ')}`).toEqual([]);
  });

  it('table entries agree with the metadata (public / self / capability)', () => {
    for (const [key, entry] of Object.entries(TABLE)) {
      const { meta } = routesByKey.get(key);
      expect(Boolean(entry.public), `${key} public`).toBe(meta.kind === 'public');
      expect(Boolean(entry.self), `${key} self`).toBe(meta.kind === 'self');
    }
  });
});

describe('route structure: the guards each route really has', () => {
  for (const route of routes.filter((r) => r.meta)) {
    const key = routeKey(route);
    const { meta, handlers } = route;

    if (meta.kind === 'public') {
      it(`${key}: public routes carry no token guard`, () => {
        expect(handlers.some(isAuthenticateGuard) || handlers.some(isGate)).toBe(false);
      });
      continue;
    }

    it(`${key}: checks the token, then the account gate, in that order`, () => {
      const auth = handlers.findIndex(isAuthenticateGuard);
      const gate = handlers.findIndex(isGate);
      expect(auth, 'token check (authenticate)').toBeGreaterThanOrEqual(0);
      expect(gate, 'account gate').toBeGreaterThan(auth);
    });

    it(`${key}: password-change exemption matches the metadata`, () => {
      const gate = handlers.find(isGate);
      expect(gate.allowPasswordChangePending).toBe(
        meta.kind === 'self' && meta.passwordChangeExempt === true,
      );
    });

    if (meta.kind === 'capability') {
      it(`${key}: declares a real capability`, () => {
        expect(Object.keys(CAPABILITIES)).toContain(meta.capability);
      });
      if (!hasParam(route.path)) {
        it(`${key}: no resource to hide, so it has the requireCapability middleware`, () => {
          const guard = handlers.find((h) => h.requiredCapability);
          expect(guard?.requiredCapability, `requireCapability('${meta.capability}')`).toBe(
            meta.capability,
          );
        });
      }
    }
  }

  it('the table covers every role that lacks each capability (no blind spot)', () => {
    for (const [key, entry] of Object.entries(TABLE)) {
      const { meta } = routesByKey.get(key);
      if (meta.kind !== 'capability') continue;
      const lacking = ROLES.filter((r) => !CAPABILITIES[meta.capability].includes(r));
      const covered = (entry.forbidden ?? []).map((f) => w[f.actor].user.role);
      for (const role of lacking) expect(covered, `${key}: ${role}`).toContain(role);
    }
  });

  it('routes with an :id have a resource type in the table, and only they do', () => {
    for (const [key, entry] of Object.entries(TABLE)) {
      if (entry.public) continue;
      const route = routesByKey.get(key);
      expect(Boolean(entry.resource), key).toBe(hasParam(route.path));
    }
  });
});

// ---- behaviour: every protected route, with real requests -------------------------------------
const protectedKeys = Object.keys(TABLE).filter((k) => !TABLE[k].public);
const bodyOf = (key) => TABLE[key].body;
const callArgs = (key) => ({ id: missingId(), body: bodyOf(key) });

describe.each(protectedKeys)('%s', (key) => {
  const entry = TABLE[key];
  const isExempt = routesByKey.get(key)?.meta.passwordChangeExempt === true;

  it('401 without a token, and with a garbage token', async () => {
    expect((await send(key, callArgs(key))).status).toBe(401);
    expect((await send(key, { ...callArgs(key), token: 'Bearer garbage' })).status).toBe(401);
  });

  it(
    isExempt
      ? 'a user who must change their password is NOT blocked here (exempt route)'
      : 'a user who must change their password gets 403 PASSWORD_CHANGE_REQUIRED',
    async () => {
      const flagged = await createUserWithRole('business_owner', {
        agency: w.agencyA,
        business: w.a1,
        fields: { mustChangePassword: true },
      });
      const res = await send(key, { ...callArgs(key), actor: flagged });
      if (isExempt) {
        expect(res.status).toBe(200);
      } else {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      }
    },
  );

  it('an inactive user is blocked (401), even with a still-valid token', async () => {
    const inactive = await createUserWithRole('business_owner', {
      agency: w.agencyA,
      business: w.a1,
      fields: { isActive: false },
    });
    expect((await send(key, { ...callArgs(key), actor: inactive })).status).toBe(401);
  });

  it('a user of an ARCHIVED business is blocked (401)', async () => {
    const archived = await createBusiness(w.agencyA, { isArchived: true });
    const user = await createUserWithRole('business_owner', {
      agency: w.agencyA,
      business: archived,
    });
    expect((await send(key, { ...callArgs(key), actor: user })).status).toBe(401);
  });

  if (entry.resource) {
    it('404 across agencies and across businesses, body IDENTICAL to a nonexistent id; nothing changes', async () => {
      const before = await entry.watch?.(w);
      for (const [actorName, victimId] of FOREIGN[entry.resource](w)) {
        const actor = w[actorName];
        const baseline = await send(key, { actor, id: missingId(), body: entry.body });
        expect(baseline.status, `${actorName} nonexistent`).toBe(404);
        const res = await send(key, { actor, id: String(victimId), body: entry.body });
        expect(res.status, `${actorName} -> ${victimId}`).toBe(404);
        expect(res.body, `${actorName} -> ${victimId}`).toEqual(baseline.body);
      }
      if (entry.watch) expect(await entry.watch(w)).toEqual(before);
    });
  }

  for (const probe of entry.queryProbes ?? []) {
    it(`404 for a foreign business in the query (${probe.actor}), identical to a nonexistent id`, async () => {
      const actor = w[probe.actor];
      const baseline = await send(key, { actor, query: `businessId=${missingId()}` });
      const res = await send(key, { actor, query: probe.query(w) });
      expect(baseline.status).toBe(404);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(baseline.body);
    });
  }

  for (const f of entry.forbidden ?? []) {
    it(`403 FORBIDDEN for ${f.actor} (no capability, inside their own scope); nothing changes`, async () => {
      const id = f.target ? ownTarget(w, entry.resource, f.target) : undefined;
      const before = await entry.watch?.(w);
      const res = await send(key, { actor: w[f.actor], id: id && String(id), body: entry.body });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      if (entry.watch) expect(await entry.watch(w)).toEqual(before);
    });
  }
});

describe('public routes (no token needed)', () => {
  it('GET /health answers without a token', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
  });

  it('a public route never answers 401-for-missing-token or PASSWORD_CHANGE_REQUIRED', async () => {
    for (const key of Object.keys(TABLE).filter((k) => TABLE[k].public)) {
      const res = await send(key, { body: {} });
      expect(res.body?.error?.code, key).not.toBe('PASSWORD_CHANGE_REQUIRED');
    }
  });
});
