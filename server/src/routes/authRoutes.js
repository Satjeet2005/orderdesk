import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { protect } from '../middleware/accountGate.js';
import {
  changePasswordBody,
  emptyBody,
  emptyQuery,
  loginBody,
  registerAgencyBody,
} from '../validators/authSchemas.js';
import * as auth from '../controllers/authController.js';

export function createAuthRouter() {
  const router = Router();
  const noInput = validate({ query: emptyQuery, body: emptyBody });

  router.post(
    '/register-agency',
    validate({ query: emptyQuery, body: registerAgencyBody }),
    auth.registerAgency,
  );
  router.post('/login', validate({ query: emptyQuery, body: loginBody }), auth.login);
  router.post('/refresh', noInput, auth.refresh);
  router.post('/logout', noInput, auth.logout);
  // me and change-password stay reachable while a password change is pending.
  const pendingOk = { allowPasswordChangePending: true };
  router.get('/me', validate({ query: emptyQuery }), ...protect(pendingOk), auth.me);
  router.post(
    '/change-password',
    validate({ query: emptyQuery, body: changePasswordBody }),
    ...protect(pendingOk),
    auth.changePassword,
  );
  return router;
}
