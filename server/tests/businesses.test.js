import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { Business } from '../src/models/Business.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createBusiness, createUserWithRole, loginAs } from './helpers/auth.js';
import { api as makeApi, buildWorld } from './helpers/world.js';

const app = createApp();
const api = makeApi(app);
let w;

beforeAll(async () => {
  await startDb();
  await Business.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  w = await buildWorld();
});

const missingId = () => new mongoose.Types.ObjectId().toString();
const names = (res) => res.body.data.map((b) => b.name);

describe('authentication on every business route', () => {
  it('rejects requests without a token (401)', async () => {
    const id = String(w.a1._id);
    for (const [method, path] of [
      ['get', '/businesses'],
      ['post', '/businesses'],
      ['get', `/businesses/${id}`],
      ['patch', `/businesses/${id}`],
      ['post', `/businesses/${id}/archive`],
    ]) {
      expect((await api(method, path, null, {})).status, `${method} ${path}`).toBe(401);
    }
  });

  it('a user who must change their password is blocked (403 PASSWORD_CHANGE_REQUIRED)', async () => {
    const staff = await createUserWithRole('business_staff', {
      agency: w.agencyA,
      business: w.a1,
      fields: { mustChangePassword: true },
    });
    const res = await api('get', '/businesses', staff);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });
});

describe('GET /businesses', () => {
  it('an admin sees every business of their own agency and nothing from another', async () => {
    const res = await api('get', '/businesses', w.adminA);
    expect(res.status).toBe(200);
    expect(names(res)).toEqual(['A1 Business', 'A2 Business']);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(names(await api('get', '/businesses', w.adminB))).toEqual(['B1 Business']);
  });

  it('business users see only their own business', async () => {
    expect(names(await api('get', '/businesses', w.ownerA1))).toEqual(['A1 Business']);
    expect(names(await api('get', '/businesses', w.staffA1))).toEqual(['A1 Business']);
    expect(names(await api('get', '/businesses', w.ownerA2))).toEqual(['A2 Business']);
  });

  it('list items are summaries: no knowledge, keys or tokens', async () => {
    await Business.updateOne({ _id: w.a1._id }, { knowledge: 'secret facts' });
    const body = JSON.stringify((await api('get', '/businesses', w.adminA)).body);
    expect(body).not.toContain('secret facts');
    expect(body).not.toContain(w.a1.form.publicKey);
    expect(body).not.toContain(w.a1.meta.verifyToken);
    expect(body).not.toContain('secretEnc');
  });

  it('is paginated with correct meta, a limit cap of 100, and an empty page past the end', async () => {
    for (let i = 0; i < 5; i++) await createBusiness(w.agencyA, { name: `Extra ${i}` });
    const page1 = await api('get', '/businesses?limit=3', w.adminA);
    expect(page1.body.data).toHaveLength(3);
    expect(page1.body.meta).toEqual({ page: 1, limit: 3, total: 7, totalPages: 3 });
    const page3 = await api('get', '/businesses?limit=3&page=3', w.adminA);
    expect(page3.body.data).toHaveLength(1);
    const past = await api('get', '/businesses?limit=3&page=9', w.adminA);
    expect(past.body.data).toEqual([]);
    expect(past.body.meta.total).toBe(7);
    expect((await api('get', '/businesses?limit=5000', w.adminA)).body.meta.limit).toBe(100);
    // Pages never overlap.
    const all = [
      ...page1.body.data,
      ...(await api('get', '/businesses?limit=3&page=2', w.adminA)).body.data,
      ...page3.body.data,
    ];
    expect(new Set(all.map((b) => b.id)).size).toBe(7);
  });

  it('hides archived businesses', async () => {
    await Business.updateOne({ _id: w.a2._id }, { isArchived: true });
    expect(names(await api('get', '/businesses', w.adminA))).toEqual(['A1 Business']);
  });

  it('rejects unknown and operator query keys (400)', async () => {
    expect((await api('get', '/businesses?name[$ne]=x', w.adminA)).status).toBe(400);
    expect((await api('get', '/businesses?agencyId=' + w.agencyB._id, w.adminA)).status).toBe(400);
    expect((await api('get', '/businesses?page=0', w.adminA)).status).toBe(400);
  });
});

describe('POST /businesses', () => {
  const valid = {
    name: 'Skyline Homes',
    vertical: 'real_estate',
    city: 'Mohali',
    serviceAreas: ['Sector 70', 'Kharar'],
    website: 'https://skyline.example',
    tone: 'formal',
    knowledge: 'Open 10 to 6.',
    whatsappDisplayNumber: '+919000000009',
  };

  it('an admin creates a business in their own agency with generated keys', async () => {
    const res = await api('post', '/businesses', w.adminA, valid);
    expect(res.status).toBe(201);
    const b = res.body.business;
    expect(b).toMatchObject({ ...valid, agencyId: String(w.agencyA._id), isArchived: false });
    expect(Buffer.from(b.form.publicKey, 'base64url').length).toBeGreaterThanOrEqual(24);
    expect(Buffer.from(b.meta.verifyToken, 'base64url').length).toBeGreaterThanOrEqual(24);
    expect(JSON.stringify(res.body)).not.toContain('secretEnc');
    // It shows up for that admin and not for the other agency.
    expect(names(await api('get', '/businesses', w.adminA))).toContain('Skyline Homes');
    expect(names(await api('get', '/businesses', w.adminB))).not.toContain('Skyline Homes');
  });

  it('only a name is required, and every business gets its own keys', async () => {
    const a = (await api('post', '/businesses', w.adminA, { name: 'Min One' })).body.business;
    const b = (await api('post', '/businesses', w.adminA, { name: 'Min Two' })).body.business;
    expect(a).toMatchObject({ vertical: 'generic', tone: 'friendly', serviceAreas: [] });
    expect(a.form.publicKey).not.toBe(b.form.publicKey);
    expect(a.meta.verifyToken).not.toBe(b.meta.verifyToken);
  });

  it('owners and staff cannot create businesses (403)', async () => {
    for (const who of [w.ownerA1, w.staffA1]) {
      const res = await api('post', '/businesses', who, valid);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
    expect(await Business.countDocuments({ name: 'Skyline Homes' })).toBe(0);
  });

  it('rejects ids, keys, flags and unknown fields in the body (strict whitelist)', async () => {
    for (const extra of [
      { agencyId: String(w.agencyB._id) },
      { _id: missingId() },
      { id: missingId() },
      { isArchived: true },
      { form: { publicKey: 'chosen-by-attacker-0123456789' } },
      { meta: { verifyToken: 'x'.repeat(30) } },
      { 'form.publicKey': 'x' },
      { $set: { name: 'x' } },
      { createdAt: new Date().toISOString() },
    ]) {
      const res = await api('post', '/businesses', w.adminA, { ...valid, ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect(await Business.countDocuments({ name: 'Skyline Homes' })).toBe(0);
  });

  it('validates field rules', async () => {
    const bad = [
      { name: 'x' },
      { name: 'x'.repeat(81) },
      { vertical: 'restaurant' },
      { tone: 'rude' },
      { website: 'javascript:alert(1)' },
      { website: 'ftp://files.example' },
      { website: 'not a url' },
      { whatsappDisplayNumber: '98765 43210' },
      { knowledge: 'x'.repeat(4001) },
      { serviceAreas: Array.from({ length: 21 }, (_, i) => `Area ${i}`) },
      { serviceAreas: [''] },
    ];
    for (const extra of bad) {
      const res = await api('post', '/businesses', w.adminA, { ...valid, ...extra });
      expect(res.status, JSON.stringify(extra).slice(0, 60)).toBe(400);
    }
    const max = await api('post', '/businesses', w.adminA, {
      ...valid,
      knowledge: 'x'.repeat(4000),
    });
    expect(max.status).toBe(201);
  });
});

describe('GET /businesses/:id', () => {
  it('an admin reads any business in their agency, including the verify token', async () => {
    for (const b of [w.a1, w.a2]) {
      const res = await api('get', `/businesses/${b._id}`, w.adminA);
      expect(res.status).toBe(200);
      expect(res.body.business).toMatchObject({ id: String(b._id), name: b.name });
      expect(res.body.business.meta.verifyToken).toBe(b.meta.verifyToken);
    }
  });

  it('an owner reads their own business with the verify token; staff get it without `meta`', async () => {
    const owner = await api('get', `/businesses/${w.a1._id}`, w.ownerA1);
    expect(owner.body.business.meta.verifyToken).toBe(w.a1.meta.verifyToken);
    const staff = await api('get', `/businesses/${w.a1._id}`, w.staffA1);
    expect(staff.status).toBe(200);
    expect(staff.body.business).not.toHaveProperty('meta');
    expect(JSON.stringify(staff.body)).not.toContain(w.a1.meta.verifyToken);
    expect(staff.body.business.form.publicKey).toBe(w.a1.form.publicKey); // the public form key is not secret
  });

  it('never returns secretEnc, even when one is stored', async () => {
    await Business.updateOne(
      { _id: w.a1._id },
      { 'meta.secretEnc': { ciphertext: 'CIPHER-XYZ', iv: 'IV-XYZ', tag: 'TAG-XYZ' } },
    );
    for (const who of [w.adminA, w.ownerA1, w.staffA1]) {
      const text = JSON.stringify((await api('get', `/businesses/${w.a1._id}`, who)).body);
      expect(text).not.toContain('secretEnc');
      expect(text).not.toContain('CIPHER-XYZ');
    }
  });

  it('cross-tenant access is a 404 whose body is IDENTICAL to a nonexistent id', async () => {
    const nonexistent = await api('get', `/businesses/${missingId()}`, w.adminA);
    expect(nonexistent.status).toBe(404);
    const attempts = [
      api('get', `/businesses/${w.b1._id}`, w.adminA), // other agency
      api('get', `/businesses/${w.a1._id}`, w.adminB), // other agency, reversed
      api('get', `/businesses/${w.a2._id}`, w.ownerA1), // same agency, other business
      api('get', `/businesses/${w.a2._id}`, w.staffA1),
      api('get', `/businesses/${w.b1._id}`, w.ownerA1),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(nonexistent.body);
    }
  });

  it('a malformed id is a 400, an admin can read an archived business', async () => {
    expect((await api('get', '/businesses/not-an-id', w.adminA)).status).toBe(400);
    await Business.updateOne({ _id: w.a2._id }, { isArchived: true });
    const res = await api('get', `/businesses/${w.a2._id}`, w.adminA);
    expect(res.status).toBe(200);
    expect(res.body.business.isArchived).toBe(true);
  });
});

describe('PATCH /businesses/:id', () => {
  it('an owner updates their own profile; keys and ids are untouched', async () => {
    const res = await api('patch', `/businesses/${w.a1._id}`, w.ownerA1, {
      name: 'A1 Renamed',
      tone: 'formal',
      serviceAreas: ['Sector 1'],
      knowledge: 'x'.repeat(4000),
    });
    expect(res.status).toBe(200);
    expect(res.body.business).toMatchObject({ name: 'A1 Renamed', tone: 'formal' });
    const saved = await Business.findById(w.a1._id).lean();
    expect(saved.name).toBe('A1 Renamed');
    expect(saved.form.publicKey).toBe(w.a1.form.publicKey);
    expect(saved.meta.verifyToken).toBe(w.a1.meta.verifyToken);
    expect(String(saved.agencyId)).toBe(String(w.agencyA._id));
  });

  it('an admin updates any business in their agency', async () => {
    const res = await api('patch', `/businesses/${w.a2._id}`, w.adminA, { city: 'Panchkula' });
    expect(res.status).toBe(200);
    expect(res.body.business.city).toBe('Panchkula');
  });

  it('staff cannot edit (403 in their own business), and foreign businesses are 404 first', async () => {
    const own = await api('patch', `/businesses/${w.a1._id}`, w.staffA1, { city: 'X City' });
    expect(own.status).toBe(403);
    expect(own.body.error.code).toBe('FORBIDDEN');
    expect((await Business.findById(w.a1._id)).city).toBeUndefined();

    const nonexistent = await api('patch', `/businesses/${missingId()}`, w.staffA1, {
      city: 'X City',
    });
    const foreign = await api('patch', `/businesses/${w.b1._id}`, w.staffA1, { city: 'X City' });
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(nonexistent.body);
  });

  it('cross-tenant writes are 404 with an identical body, and change nothing', async () => {
    const nonexistent = await api('patch', `/businesses/${missingId()}`, w.ownerA1, {
      city: 'Hacked',
    });
    const attempts = [
      api('patch', `/businesses/${w.a2._id}`, w.ownerA1, { city: 'Hacked' }), // sibling business
      api('patch', `/businesses/${w.b1._id}`, w.ownerA1, { city: 'Hacked' }), // other agency
      api('patch', `/businesses/${w.b1._id}`, w.adminA, { city: 'Hacked' }),
      api('patch', `/businesses/${w.a1._id}`, w.adminB, { city: 'Hacked' }),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(nonexistent.body);
    }
    expect(await Business.countDocuments({ city: 'Hacked' })).toBe(0);
  });

  it('only whitelisted fields are accepted (everything else is a 400)', async () => {
    for (const extra of [
      { agencyId: String(w.agencyB._id) },
      { isArchived: true },
      { form: { publicKey: 'x' } },
      { 'form.publicKey': 'x' },
      { meta: { verifyToken: 'x' } },
      { _id: missingId() },
      { id: missingId() },
      { createdAt: '2020-01-01' },
      { $set: { name: 'x' } },
      { 'a.b': 1 },
    ]) {
      const res = await api('patch', `/businesses/${w.a1._id}`, w.ownerA1, {
        name: 'Valid Name',
        ...extra,
      });
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect((await Business.findById(w.a1._id)).name).toBe('A1 Business');
  });

  it('knowledge is capped at 4,000 characters; an empty body is rejected', async () => {
    expect(
      (await api('patch', `/businesses/${w.a1._id}`, w.ownerA1, { knowledge: 'x'.repeat(4001) }))
        .status,
    ).toBe(400);
    expect(
      (await api('patch', `/businesses/${w.a1._id}`, w.ownerA1, { knowledge: 'x'.repeat(4000) }))
        .status,
    ).toBe(200);
    expect((await api('patch', `/businesses/${w.a1._id}`, w.ownerA1, {})).status).toBe(400);
  });

  it('null clears an optional field', async () => {
    await api('patch', `/businesses/${w.a1._id}`, w.ownerA1, {
      city: 'Mohali',
      website: 'https://a.example',
    });
    const res = await api('patch', `/businesses/${w.a1._id}`, w.ownerA1, {
      city: null,
      website: null,
    });
    expect(res.status).toBe(200);
    expect(res.body.business).toMatchObject({ city: null, website: null });
    expect((await Business.findById(w.a1._id).lean()).city).toBeUndefined();
    // name is required: it cannot be cleared.
    expect((await api('patch', `/businesses/${w.a1._id}`, w.ownerA1, { name: null })).status).toBe(
      400,
    );
  });

  it('an archived business cannot be edited (409)', async () => {
    await Business.updateOne({ _id: w.a2._id }, { isArchived: true });
    const res = await api('patch', `/businesses/${w.a2._id}`, w.adminA, { city: 'Nope' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });
});

describe('POST /businesses/:id/archive', () => {
  it('an admin archives a business: it leaves lists and its users are locked out at once', async () => {
    expect((await api('get', '/businesses', w.staffA1)).status).toBe(200);
    const res = await api('post', `/businesses/${w.a1._id}/archive`, w.adminA, {});
    expect(res.status).toBe(200);
    expect(res.body.business.isArchived).toBe(true);

    expect(names(await api('get', '/businesses', w.adminA))).toEqual(['A2 Business']);
    // Archived-business rule: its users are blocked at the gate (existing tokens) and at login.
    expect((await api('get', '/businesses', w.staffA1)).status).toBe(401);
    expect((await api('get', '/businesses', w.ownerA1)).status).toBe(401);
    expect((await loginAs(app, 'owner.a1@example.com')).status).toBe(401);
    // Other businesses and the admin are unaffected.
    expect((await api('get', '/businesses', w.ownerA2)).status).toBe(200);
    expect((await api('get', '/businesses', w.adminA)).status).toBe(200);
  });

  it('is idempotent', async () => {
    await api('post', `/businesses/${w.a1._id}/archive`, w.adminA, {});
    expect((await api('post', `/businesses/${w.a1._id}/archive`, w.adminA, {})).status).toBe(200);
  });

  it('owners and staff cannot archive (403), not even their own business', async () => {
    for (const who of [w.ownerA1, w.staffA1]) {
      const res = await api('post', `/businesses/${w.a1._id}/archive`, who, {});
      expect(res.status).toBe(403);
    }
    expect((await Business.findById(w.a1._id)).isArchived).toBe(false);
  });

  it('cross-tenant archive is a 404 identical to a nonexistent id, and archives nothing', async () => {
    const nonexistent = await api('post', `/businesses/${missingId()}/archive`, w.adminA, {});
    for (const res of [
      await api('post', `/businesses/${w.b1._id}/archive`, w.adminA, {}),
      await api('post', `/businesses/${w.a1._id}/archive`, w.adminB, {}),
      await api('post', `/businesses/${w.a2._id}/archive`, w.ownerA1, {}),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(nonexistent.body);
    }
    expect(await Business.countDocuments({ isArchived: true })).toBe(0);
  });

  it('takes no body (400)', async () => {
    expect(
      (await api('post', `/businesses/${w.a1._id}/archive`, w.adminA, { isArchived: false }))
        .status,
    ).toBe(400);
  });
});
