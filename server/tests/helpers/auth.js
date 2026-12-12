import request from 'supertest';
import bcrypt from 'bcryptjs';
import { Agency } from '../../src/models/Agency.js';
import { Business } from '../../src/models/Business.js';
import { User } from '../../src/models/User.js';
import { signAccessToken } from '../../src/utils/tokens.js';

export const validSignup = {
  name: 'Asha Rao',
  agencyName: 'Rao Marketing',
  email: 'asha@example.com',
  password: 'Passw0rd123',
};
// Kept as the short name the credential tests use (email + password are what matter there).
export const validUser = validSignup;

// Returns the "refreshToken=..." pair from a Set-Cookie header, ready for a Cookie header.
export function refreshCookie(res) {
  const header = (res.headers['set-cookie'] ?? []).find((c) => c.startsWith('refreshToken='));
  return header ? header.split(';')[0] : null;
}

export const registerAgency = (app, overrides = {}) =>
  request(app)
    .post('/api/v1/auth/register-agency')
    .send({ ...validSignup, ...overrides });

let counter = 0;
const next = () => (counter += 1);

export const createAgency = (overrides = {}) =>
  Agency.create({ name: `Agency ${next()}`, slug: `agency-${next()}`, ...overrides });

export const createBusiness = (agency, overrides = {}) =>
  Business.create({ agencyId: agency._id, name: `Business ${next()}`, ...overrides });

export const loginAs = (app, email, password = 'Passw0rd123') =>
  request(app).post('/api/v1/auth/login').send({ email, password });

/**
 * Creates a user directly (bypassing the API) with any role, plus a valid access token.
 * Creates its own agency (and business, for business roles) unless `agency` / `business` are
 * passed, so two calls give two isolated tenants and sharing is always explicit.
 * `fields` are extra User fields (isActive, mustChangePassword, isDemoAccount, ...).
 */
export async function createUserWithRole(role, { email, agency, business, fields = {} } = {}) {
  const theAgency = agency ?? (await createAgency());
  const needsBusiness = role !== 'agency_admin';
  const theBusiness = needsBusiness ? (business ?? (await createBusiness(theAgency))) : null;
  const passwordHash = await bcrypt.hash('Passw0rd123', 4);
  const user = await User.create({
    name: `Test ${role}`,
    email: email ?? `${role}-${next()}@example.com`,
    passwordHash,
    role,
    agencyId: theAgency._id,
    businessId: theBusiness?._id ?? null,
    ...fields,
  });
  const token = signAccessToken({
    id: user._id.toString(),
    role,
    agencyId: theAgency._id.toString(),
    businessId: theBusiness ? theBusiness._id.toString() : null,
  });
  return { user, token, authHeader: `Bearer ${token}`, agency: theAgency, business: theBusiness };
}
