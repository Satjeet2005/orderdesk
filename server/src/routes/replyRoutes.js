import { Router } from 'express';
import { protect } from '../middleware/accountGate.js';
import { validate } from '../middleware/validate.js';
import { emptyBody, emptyQuery } from '../validators/authSchemas.js';
import { idParams } from '../validators/common.js';
import { draftReplyBody, editReplyBody } from '../validators/replySchemas.js';
import * as reply from '../controllers/replyController.js';
import { capabilityRoute, defineRoute } from './routeMeta.js';

// Each service resolves the :id inside the caller's scope first (404, identical for "missing" and
// "someone else's") and only then checks the capability.
export function createReplyRouter() {
  const router = Router();
  const auth = protect();
  const work = capabilityRoute('leads:work');

  defineRoute(
    router,
    'get',
    '/leads/:id/replies',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery }),
    reply.list,
  );
  defineRoute(
    router,
    'post',
    '/leads/:id/replies',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: draftReplyBody }),
    reply.create,
  );
  defineRoute(
    router,
    'patch',
    '/replies/:id',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: editReplyBody }),
    reply.edit,
  );
  defineRoute(
    router,
    'post',
    '/replies/:id/opened',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    reply.opened,
  );
  defineRoute(
    router,
    'post',
    '/replies/:id/mark-sent',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    reply.markSent,
  );
  return router;
}
