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

// strictObject: unknown keys (e.g. "role") are rejected, so nobody can self-assign a role.
export const registerBody = z.strictObject({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(60),
  email,
  password,
});

export const loginBody = z.strictObject({ email, password: bounded });

export const emptyBody = z.strictObject({});
export const emptyQuery = z.strictObject({});
