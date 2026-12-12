import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/requireRole.js';
import { emptyBody, emptyQuery } from '../validators/authSchemas.js';
import { idParams } from '../validators/common.js';
import { createOrderBody, idempotencyHeaders, mineQuery } from '../validators/orderSchemas.js';
import * as orders from '../controllers/orderController.js';

export function createOrderRouter() {
  const router = Router();
  const customerOnly = [authenticate, requireRole('customer')];

  router.post(
    '/',
    ...customerOnly,
    validate({ query: emptyQuery, body: createOrderBody, headers: idempotencyHeaders }),
    orders.create,
  );
  // Must come before /:id or "mine" would be read as an id.
  router.get('/mine', ...customerOnly, validate({ query: mineQuery }), orders.mine);
  router.get(
    '/:id',
    authenticate,
    validate({ params: idParams, query: emptyQuery }),
    orders.getOne,
  );
  router.patch(
    '/:id/cancel',
    ...customerOnly,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    orders.cancel,
  );
  return router;
}
