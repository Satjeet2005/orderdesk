import request from 'supertest';
import { createAgency, createBusiness, createUserWithRole } from './auth.js';

/**
 * Two isolated agencies:
 *   A: admin, businesses A1 (owner, staff) and A2 (owner)
 *   B: admin, business B1 (owner)
 * Every actor is `{ user, token, authHeader, agency, business }`.
 */
export async function buildWorld() {
  const agencyA = await createAgency({ name: 'Agency A' });
  const agencyB = await createAgency({ name: 'Agency B' });
  const a1 = await createBusiness(agencyA, { name: 'A1 Business' });
  const a2 = await createBusiness(agencyA, { name: 'A2 Business' });
  const b1 = await createBusiness(agencyB, { name: 'B1 Business' });

  const as = (role, agency, business, email) =>
    createUserWithRole(role, { agency, business, email });
  return {
    agencyA,
    agencyB,
    a1,
    a2,
    b1,
    adminA: await as('agency_admin', agencyA, null, 'admin.a@example.com'),
    ownerA1: await as('business_owner', agencyA, a1, 'owner.a1@example.com'),
    staffA1: await as('business_staff', agencyA, a1, 'staff.a1@example.com'),
    ownerA2: await as('business_owner', agencyA, a2, 'owner.a2@example.com'),
    adminB: await as('agency_admin', agencyB, null, 'admin.b@example.com'),
    ownerB1: await as('business_owner', agencyB, b1, 'owner.b1@example.com'),
  };
}

// api(app)('post', '/businesses', actor, body) -> supertest response
export const api = (app) => (method, path, actor, body) => {
  const req = request(app)[method](`/api/v1${path}`);
  if (actor) req.set('Authorization', actor.authHeader);
  return body === undefined ? req : req.send(body);
};
