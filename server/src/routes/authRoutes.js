import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/authenticate.js';
import { emptyBody, emptyQuery, loginBody, registerBody } from '../validators/authSchemas.js';
import * as auth from '../controllers/authController.js';

export function createAuthRouter() {
  const router = Router();
  const noInput = validate({ query: emptyQuery, body: emptyBody });

  router.post('/register', validate({ query: emptyQuery, body: registerBody }), auth.register);
  router.post('/login', validate({ query: emptyQuery, body: loginBody }), auth.login);
  router.post('/refresh', noInput, auth.refresh);
  router.post('/logout', noInput, auth.logout);
  router.get('/me', validate({ query: emptyQuery }), authenticate, auth.me);
  return router;
}
