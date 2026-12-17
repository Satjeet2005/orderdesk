import { Router } from 'express';
import { createAuthRouter } from './authRoutes.js';
import { createBusinessRouter } from './businessRoutes.js';
import { createFormRouter } from './formRoutes.js';
import { createIntegrationRouter } from './integrationRoutes.js';
import { createLeadRouter } from './leadRoutes.js';
import { createPublicRouter } from './publicRoutes.js';
import { createReplyRouter } from './replyRoutes.js';
import { createUserRouter } from './userRoutes.js';

export function createApiRouter({ authLimiter, publicLimiters }) {
  const router = Router();
  router.use('/auth', authLimiter, createAuthRouter());
  router.use('/businesses', createBusinessRouter());
  router.use('/public', createPublicRouter({ publicLimiters }));
  router.use(createFormRouter());
  router.use(createIntegrationRouter());
  router.use(createLeadRouter());
  router.use(createReplyRouter());
  router.use('/users', createUserRouter());
  return router;
}
