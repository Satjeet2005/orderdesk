import { z } from 'zod';

// Replacing the secret breaks the sender's signatures until it is updated there, so it must be
// asked for explicitly (like the form key). The same route also creates the first secret.
export const rotateSecretBody = z.strictObject({
  confirmRotate: z.literal(
    true,
    'Set confirmRotate to true to create or replace the webhook secret',
  ),
});

export const simulateBody = z.strictObject({
  template: z.number().int().min(0).max(3).optional(),
  // Sending the same id again simulates Meta redelivering a lead (a replay).
  leadgenId: z
    .string()
    .trim()
    .regex(/^[\w.-]{1,64}$/)
    .optional(),
});
