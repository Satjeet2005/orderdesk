import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { CAPABILITIES, ROLES } from '../src/config/constants.js';
import { assertCapability, requireCapability } from '../src/middleware/requireCapability.js';
import { resolveBusiness, scopeFor, tenantFilter } from '../src/services/tenancy.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createAgency, createBusiness } from './helpers/auth.js';

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const admin = (agency) => ({
  id: 'a',
  role: 'agency_admin',
  agencyId: String(agency._id),
  businessId: null,
});
const owner = (agency, business) => ({
  id: 'o',
  role: 'business_owner',
  agencyId: String(agency._id),
  businessId: String(business._id),
});

describe('scopeFor and tenantFilter', () => {
  it('admins are scoped to the agency; business users to agency + business', () => {
    expect(scopeFor({ agencyId: 'A', businessId: null })).toEqual({ agencyId: 'A' });
    expect(scopeFor({ agencyId: 'A', businessId: 'B' })).toEqual({
      agencyId: 'A',
      businessId: 'B',
    });
  });

  it('tenantFilter merges the scope into a filter, and the scope always wins', () => {
    const user = { agencyId: 'A', businessId: 'B' };
    expect(tenantFilter(user, { status: 'new' })).toEqual({
      status: 'new',
      agencyId: 'A',
      businessId: 'B',
    });
    expect(tenantFilter(user, { agencyId: 'EVIL', businessId: 'EVIL' })).toEqual({
      agencyId: 'A',
      businessId: 'B',
    });
  });
});

describe('resolveBusiness', () => {
  it('an admin reaches any business of their own agency', async () => {
    const agency = await createAgency();
    const b1 = await createBusiness(agency);
    const b2 = await createBusiness(agency);
    expect(String((await resolveBusiness(admin(agency), String(b1._id)))._id)).toBe(String(b1._id));
    expect(String((await resolveBusiness(admin(agency), String(b2._id)))._id)).toBe(String(b2._id));
  });

  it('an admin gets 404 for another agency’s business, and the body equals the nonexistent-id 404', async () => {
    const mine = await createAgency();
    const theirs = await createAgency();
    const foreign = await createBusiness(theirs);
    const missing = new mongoose.Types.ObjectId().toString();

    const a = await resolveBusiness(admin(mine), String(foreign._id)).catch((e) => e);
    const b = await resolveBusiness(admin(mine), missing).catch((e) => e);
    expect(a.code).toBe('NOT_FOUND');
    expect({ code: a.code, status: a.status, message: a.message }).toEqual({
      code: b.code,
      status: b.status,
      message: b.message,
    });
  });

  it('a business user always gets their own business, with or without an id', async () => {
    const agency = await createAgency();
    const business = await createBusiness(agency);
    const user = owner(agency, business);
    expect(String((await resolveBusiness(user))._id)).toBe(String(business._id));
    expect(String((await resolveBusiness(user, String(business._id)))._id)).toBe(
      String(business._id),
    );
  });

  it('a business user naming another business (even in the same agency) gets 404', async () => {
    const agency = await createAgency();
    const mine = await createBusiness(agency);
    const sibling = await createBusiness(agency);
    await expect(resolveBusiness(owner(agency, mine), String(sibling._id))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('an admin with no id, or malformed ids, get 404 (never a crash)', async () => {
    const agency = await createAgency();
    await expect(resolveBusiness(admin(agency))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    for (const bad of ['', 'nope', '123', { $ne: '' }]) {
      await expect(resolveBusiness(admin(agency), bad)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    }
  });

  it('archived businesses are still resolvable (callers decide what to do)', async () => {
    const agency = await createAgency();
    const archived = await createBusiness(agency, { isArchived: true });
    expect((await resolveBusiness(admin(agency), String(archived._id))).isArchived).toBe(true);
  });
});

describe('capabilities (PRD 2.2 as data)', () => {
  // Written by hand from PRD 2.2, not derived from CAPABILITIES.
  const EXPECTED = {
    'business:view': { agency_admin: true, business_owner: true, business_staff: true },
    'business:create': { agency_admin: true, business_owner: false, business_staff: false },
    'business:archive': { agency_admin: true, business_owner: false, business_staff: false },
    'business:configure': { agency_admin: true, business_owner: true, business_staff: false },
    'users:manage': { agency_admin: true, business_owner: true, business_staff: false },
    'leads:work': { agency_admin: true, business_owner: true, business_staff: true },
    'leads:triage': { agency_admin: true, business_owner: true, business_staff: false },
    'leads:delete': { agency_admin: true, business_owner: true, business_staff: false },
    'analytics:view': { agency_admin: true, business_owner: true, business_staff: false },
    'reports:manage': { agency_admin: true, business_owner: true, business_staff: false },
    'spend:manage': { agency_admin: true, business_owner: true, business_staff: false },
  };

  it('has exactly the documented capabilities and role sets', () => {
    expect(Object.keys(CAPABILITIES).sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const [capability, byRole] of Object.entries(EXPECTED)) {
      for (const role of ROLES) {
        expect(CAPABILITIES[capability].includes(role), `${capability} / ${role}`).toBe(
          byRole[role],
        );
      }
    }
  });

  it('assertCapability throws 403 FORBIDDEN when the role lacks it', () => {
    expect(() => assertCapability({ role: 'business_owner' }, 'business:configure')).not.toThrow();
    expect(() => assertCapability({ role: 'business_staff' }, 'business:configure')).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', status: 403 }),
    );
    expect(() => assertCapability({ role: 'business_owner' }, 'not:a-capability')).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' }),
    );
  });

  it('requireCapability is a route guard: 401 without a user, 403 without the capability', () => {
    const run = (req) => {
      let err;
      requireCapability('business:create')(req, {}, (e) => (err = e));
      return err;
    };
    expect(run({}).code).toBe('UNAUTHENTICATED');
    expect(run({ user: { role: 'business_owner' } }).code).toBe('FORBIDDEN');
    expect(run({ user: { role: 'agency_admin' } })).toBeUndefined();
  });
});
