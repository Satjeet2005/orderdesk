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

export function createBusinessRouter() {
  const router = Router();
  const auth = protect();

  router.get('/', ...auth, validate({ query: listBusinessesQuery }), business.list);
  // No resource to hide yet, so a plain capability check (403) is right here.
  router.post(
    '/',
    ...auth,
    requireCapability('business:create'),
    validate({ query: emptyQuery, body: createBusinessBody }),
    business.create,
  );
  // Routes with an :id resolve the business inside the caller's scope (404) in the service,
  // and only then check the capability (403).
  router.get('/:id', ...auth, validate({ params: idParams, query: emptyQuery }), business.get);
  router.patch(
    '/:id',
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: updateBusinessBody }),
    business.update,
  );
  router.post(
    '/:id/archive',
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    business.archive,
  );
  return router;
}
