import { z } from 'zod';
import { objectIdSchema, paginationShape } from './common.js';

const base = {
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(60),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email('Invalid email')),
};

// Two schemas, picked by the caller's role (see userRoutes). An owner can only create staff for
// their OWN business, so businessId and agencyId are not accepted from them at all: strictObject
// rejects the keys, and the service takes the business from the caller's scope.
export const createUserBodyForOwner = z.strictObject({
  ...base,
  role: z.literal('business_staff'),
});

// An admin names the business (it must belong to their agency; the service checks) and may
// create owners or staff. Admins are never created through the API, and agencyId is never accepted.
export const createUserBodyForAdmin = z.strictObject({
  ...base,
  role: z.enum(['business_owner', 'business_staff']),
  businessId: objectIdSchema,
});

export const listUsersQuery = z.strictObject({
  ...paginationShape,
  businessId: objectIdSchema.optional(),
});
