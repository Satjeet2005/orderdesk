import { Router } from 'express';
import { protect } from '../middleware/accountGate.js';
import { validate } from '../middleware/validate.js';
import { emptyBody, emptyQuery } from '../validators/authSchemas.js';
import { idParams } from '../validators/common.js';
import {
  createLeadBody,
  createLeadHeaders,
  listLeadsQuery,
  noteBody,
  noteParams,
  transitionBody,
  updateLeadBody,
} from '../validators/leadSchemas.js';
import * as lead from '../controllers/leadController.js';
import { capabilityRoute, defineRoute } from './routeMeta.js';

// Every route here has an :id, so each service resolves it inside the caller's scope first
// (404, identical for "missing" and "someone else's") and only then checks the capability.
// Business-level routes live under /businesses/:id/leads; single-lead routes are /leads/:id.
export function createLeadRouter() {
  const router = Router();
  const auth = protect();
  const work = capabilityRoute('leads:work');

  defineRoute(
    router,
    'get',
    '/businesses/:id/leads',
    work,
    ...auth,
    validate({ params: idParams, query: listLeadsQuery }),
    lead.list,
  );
  defineRoute(
    router,
    'post',
    '/businesses/:id/leads',
    work,
    ...auth,
    validate({
      params: idParams,
      query: emptyQuery,
      body: createLeadBody,
      headers: createLeadHeaders,
    }),
    lead.create,
  );
  defineRoute(
    router,
    'get',
    '/businesses/:id/team',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    lead.team,
  );
  defineRoute(
    router,
    'get',
    '/businesses/:id/leads/today',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery }),
    lead.today,
  );

  defineRoute(
    router,
    'get',
    '/leads/:id',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery }),
    lead.get,
  );
  defineRoute(
    router,
    'patch',
    '/leads/:id',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: updateLeadBody }),
    lead.update,
  );
  defineRoute(
    router,
    'post',
    '/leads/:id/transition',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: transitionBody }),
    lead.transition,
  );
  defineRoute(
    router,
    'post',
    '/leads/:id/triage',
    capabilityRoute('leads:triage'),
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    lead.rerun,
  );
  defineRoute(
    router,
    'delete',
    '/leads/:id',
    capabilityRoute('leads:delete'),
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    lead.remove,
  );
  defineRoute(
    router,
    'post',
    '/leads/:id/notes',
    work,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: noteBody }),
    lead.addNote,
  );
  defineRoute(
    router,
    'delete',
    '/leads/:id/notes/:noteId',
    work,
    ...auth,
    validate({ params: noteParams, query: emptyQuery, body: emptyBody }),
    lead.removeNote,
  );
  return router;
}
