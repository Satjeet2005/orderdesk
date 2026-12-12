import { Router } from 'express';
import { protect } from '../middleware/accountGate.js';
import { validate } from '../middleware/validate.js';
import { emptyQuery } from '../validators/authSchemas.js';
import { rotateKeyBody, updateFormBody } from '../validators/businessSchemas.js';
import { idParams } from '../validators/common.js';
import * as form from '../controllers/formSettingsController.js';
import { capabilityRoute, defineRoute } from './routeMeta.js';

// Owner and admin only. Each route names a business, so the service resolves it inside the
// caller's scope first (404), then checks the capability (403).
export function createFormRouter() {
  const router = Router();
  const auth = protect();
  const configure = capabilityRoute('business:configure');

  defineRoute(
    router,
    'get',
    '/businesses/:id/form',
    configure,
    ...auth,
    validate({ params: idParams, query: emptyQuery }),
    form.get,
  );
  defineRoute(
    router,
    'patch',
    '/businesses/:id/form',
    configure,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: updateFormBody }),
    form.update,
  );
  defineRoute(
    router,
    'post',
    '/businesses/:id/form/rotate-key',
    configure,
    ...auth,
    validate({ params: idParams, query: emptyQuery, body: rotateKeyBody }),
    form.rotate,
  );
  return router;
}
