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
import { defineRoute, publicRoute, selfRoute } from './routeMeta.js';

export function createAuthRouter() {
  const router = Router();
  const noInput = validate({ query: emptyQuery, body: emptyBody });
  // me and change-password stay reachable while a password change is pending.
  const pendingOk = { allowPasswordChangePending: true };
  const self = selfRoute({ passwordChangeExempt: true });

  // Public: the credentials (or the httpOnly refresh cookie) ARE the authentication.
  defineRoute(
    router,
    'post',
    '/register-agency',
    publicRoute(),
    validate({ query: emptyQuery, body: registerAgencyBody }),
    auth.registerAgency,
  );
  defineRoute(
    router,
    'post',
    '/login',
    publicRoute(),
    validate({ query: emptyQuery, body: loginBody }),
    auth.login,
  );
  defineRoute(router, 'post', '/refresh', publicRoute(), noInput, auth.refresh);
  defineRoute(router, 'post', '/logout', publicRoute(), noInput, auth.logout);

  defineRoute(
    router,
    'get',
    '/me',
    self,
    ...protect(pendingOk),
    validate({ query: emptyQuery }),
    auth.me,
  );
  defineRoute(
    router,
    'post',
    '/change-password',
    self,
    ...protect(pendingOk),
    validate({ query: emptyQuery, body: changePasswordBody }),
    auth.changePassword,
  );
  return router;
}
