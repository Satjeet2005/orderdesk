import { Router } from 'express';
import { protect } from '../middleware/accountGate.js';
import { validate } from '../middleware/validate.js';
import { emptyBody, emptyQuery } from '../validators/authSchemas.js';
import { idParams } from '../validators/common.js';
import { rotateSecretBody, simulateBody } from '../validators/integrationSchemas.js';
import * as integration from '../controllers/integrationController.js';
import { capabilityRoute, defineRoute } from './routeMeta.js';

// Owner and admin only. Each route names a business, so the service resolves it inside the
// caller's scope first (404), then checks the capability (403).
export function createIntegrationRouter() {
  const router = Router();
  const auth = protect();
  const configure = capabilityRoute('business:configure');

  defineRoute(
    router,
    'get',
    '/businesses/:id/integrations/meta',
    configure,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: emptyBody }),
    integration.get,
  );
  defineRoute(
    router,
    'post',
    '/businesses/:id/integrations/meta/rotate-secret',
    configure,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: rotateSecretBody }),
    integration.rotate,
  );
  defineRoute(
    router,
    'post',
    '/businesses/:id/simulate/meta-lead',
    configure,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: simulateBody }),
    integration.simulate,
  );
  return router;
}
