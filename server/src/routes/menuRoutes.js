import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate, optionalAuth } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/requireRole.js';
import { emptyBody, emptyQuery } from '../validators/authSchemas.js';
import { idParams } from '../validators/common.js';
import { categoriesQuery, createBody, listQuery, updateBody } from '../validators/menuSchemas.js';
import * as menu from '../controllers/menuController.js';

export function createMenuRouter() {
  const router = Router();
  // Owner routes check auth and role first, so strangers never see validation details.
  const owner = [authenticate, requireRole('owner')];

  router.get('/', optionalAuth, validate({ query: listQuery }), menu.list);
  // Must come before /:id or "categories" would be read as an id.
  router.get('/categories', optionalAuth, validate({ query: categoriesQuery }), menu.categories);
  router.get('/:id', optionalAuth, validate({ params: idParams, query: emptyQuery }), menu.getOne);

  router.post('/', ...owner, validate({ query: emptyQuery, body: createBody }), menu.create);
  router.patch(
    '/:id',
    ...owner,
    validate({ params: idParams, query: emptyQuery, body: updateBody }),
    menu.update,
  );
  router.delete(
    '/:id',
    ...owner,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    menu.remove,
  );
  return router;
}
