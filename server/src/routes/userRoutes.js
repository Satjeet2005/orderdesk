import { Router } from 'express';
import { protect } from '../middleware/accountGate.js';
import { requireCapability } from '../middleware/requireCapability.js';
import { validate } from '../middleware/validate.js';
import { idParams } from '../validators/common.js';
import { emptyBody, emptyQuery } from '../validators/authSchemas.js';
import {
  createUserBodyForAdmin,
  createUserBodyForOwner,
  listUsersQuery,
} from '../validators/userSchemas.js';
import * as user from '../controllers/userController.js';
import { capabilityRoute, defineRoute } from './routeMeta.js';

// Which body schema applies depends on who is calling (an owner may not send businessId).
const validateCreateBody = (req, res, next) =>
  validate({
    query: emptyQuery,
    body: req.user.role === 'agency_admin' ? createUserBodyForAdmin : createUserBodyForOwner,
  })(req, res, next);

export function createUserRouter() {
  const router = Router();
  const auth = protect();
  const manage = capabilityRoute('users:manage');

  defineRoute(
    router,
    'get',
    '/',
    manage,
    ...auth,
    requireCapability('users:manage'),
    validate({ query: listUsersQuery }),
    user.list,
  );
  defineRoute(
    router,
    'post',
    '/',
    manage,
    ...auth,
    requireCapability('users:manage'),
    validateCreateBody,
    user.create,
  );
  // :id route: the target user is resolved inside the caller's scope first, then the capability.
  defineRoute(
    router,
    'post',
    '/:id/deactivate',
    manage,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    user.deactivate,
  );
  return router;
}
