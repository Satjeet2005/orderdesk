import { z } from 'zod';

// bcrypt only uses the first 72 bytes, so cap there instead of silently truncating.
const bounded = z
  .string()
  .min(1)
  .refine((v) => Buffer.byteLength(v) <= 72, 'Password must be at most 72 bytes');

const password = bounded
  .refine((v) => v.length >= 8, 'Password must be at least 8 characters')
  .refine((v) => /[A-Za-z]/.test(v), 'Password must contain a letter')
  .refine((v) => /\d/.test(v), 'Password must contain a number');

const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Invalid email'));

// strictObject: unknown keys (role, agencyId, businessId, isSandbox...) are rejected, so
// nobody can choose their own role or tenant. Public signup always creates an agency admin.
export const registerAgencyBody = z.strictObject({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(60),
  agencyName: z.string().trim().min(2, 'Agency name must be at least 2 characters').max(80),
  email,
  password,
});

export const changePasswordBody = z.strictObject({
  currentPassword: bounded,
  newPassword: password,
});

export const loginBody = z.strictObject({ email, password: bounded });

export const emptyBody = z.strictObject({});
export const emptyQuery = z.strictObject({});
