import { Router } from 'express';
import { protect } from '../middleware/accountGate.js';
import { requireCapability } from '../middleware/requireCapability.js';
import { validate } from '../middleware/validate.js';
import { idParams } from '../validators/common.js';
import { emptyBody, emptyQuery } from '../validators/authSchemas.js';
import {
  createBusinessBody,
  listBusinessesQuery,
  updateBusinessBody,
} from '../validators/businessSchemas.js';
import * as business from '../controllers/businessController.js';
import { capabilityRoute, defineRoute } from './routeMeta.js';

export function createBusinessRouter() {
  const router = Router();
  const auth = protect();

  // Routes WITHOUT an :id have no resource to hide, so a plain capability middleware (403) is
  // right. Routes WITH an :id declare the capability in their metadata but enforce it in the
  // service, after the business has been resolved inside the caller's scope (404 first, then 403).
  defineRoute(
    router,
    'get',
    '/',
    capabilityRoute('business:view'),
    ...auth,
    requireCapability('business:view'),
    validate({ query: listBusinessesQuery }),
    business.list,
  );
  defineRoute(
    router,
    'post',
    '/',
    capabilityRoute('business:create'),
    ...auth,
    requireCapability('business:create'),
    validate({ query: emptyQuery, body: createBusinessBody }),
    business.create,
  );
  defineRoute(
    router,
    'get',
    '/:id',
    capabilityRoute('business:view'),
    ...auth,
    validate({ params: idParams, query: emptyQuery }),
    business.get,
  );
  defineRoute(
    router,
    'patch',
    '/:id',
    capabilityRoute('business:configure'),
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: updateBusinessBody }),
    business.update,
  );
  defineRoute(
    router,
    'post',
    '/:id/archive',
    capabilityRoute('business:archive'),
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    business.archive,
  );
  return router;
}
