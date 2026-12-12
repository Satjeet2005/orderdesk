import { z } from 'zod';

// These mirror the server's rules (server/src/validators/authSchemas.js) so users get instant
// feedback. The server still validates everything again: this is a convenience, not security.

const email = z
  .string()
  .trim()
  .min(1, 'Email is required')
  .toLowerCase()
  .max(254, 'Email is too long')
  .pipe(z.email('Enter a valid email address'));

export const loginSchema = z.object({
  email,
  // No strength rules at login: only the server knows the real password.
  password: z.string().min(1, 'Password is required'),
});

// bcrypt reads at most 72 bytes, so the server caps there instead of silently truncating.
export const newPasswordSchema = z
  .string()
  .min(1, 'Password is required')
  .refine((v) => v.length >= 8, 'Password must be at least 8 characters')
  .refine((v) => /[A-Za-z]/.test(v), 'Password must contain a letter')
  .refine((v) => /\d/.test(v), 'Password must contain a number')
  .refine((v) => new TextEncoder().encode(v).length <= 72, 'Password must be at most 72 bytes');

// Public signup creates an agency and its first admin.
export const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(60, 'Name must be at most 60 characters'),
  agencyName: z
    .string()
    .trim()
    .min(2, 'Agency name must be at least 2 characters')
    .max(80, 'Agency name must be at most 80 characters'),
  email,
  password: newPasswordSchema,
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: newPasswordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    path: ['newPassword'],
    message: 'New password must be different from the current one',
  });

export type LoginValues = z.infer<typeof loginSchema>;
export type RegisterValues = z.infer<typeof registerSchema>;
export type ChangePasswordValues = z.infer<typeof changePasswordSchema>;
