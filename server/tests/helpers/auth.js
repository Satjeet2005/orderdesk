import request from 'supertest';
import { User } from '../../src/models/User.js';
import bcrypt from 'bcryptjs';
import { signAccessToken } from '../../src/utils/tokens.js';

export const validUser = {
  name: 'Asha Rao',
  email: 'asha@example.com',
  password: 'Passw0rd123',
};

// Returns the "refreshToken=..." pair from a Set-Cookie header, ready for a Cookie header.
export function refreshCookie(res) {
  const header = (res.headers['set-cookie'] ?? []).find((c) => c.startsWith('refreshToken='));
  return header ? header.split(';')[0] : null;
}

export const registerUser = (app, overrides = {}) =>
  request(app)
    .post('/api/v1/auth/register')
    .send({ ...validUser, ...overrides });

// Creates a user directly (bypasses register) with any role, e.g. staff or owner.
export async function createUserWithRole(role, email = `${role}@example.com`) {
  const passwordHash = await bcrypt.hash('Passw0rd123', 4);
  const user = await User.create({ name: `Test ${role}`, email, passwordHash, role });
  const token = signAccessToken({ id: user._id.toString(), role });
  return { user, token, authHeader: `Bearer ${token}` };
}
