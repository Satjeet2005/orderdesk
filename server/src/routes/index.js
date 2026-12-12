import { Router } from 'express';
import { createAuthRouter } from './authRoutes.js';
import { createBusinessRouter } from './businessRoutes.js';
import { createUserRouter } from './userRoutes.js';

export function createApiRouter({ authLimiter }) {
  const router = Router();
  router.use('/auth', authLimiter, createAuthRouter());
  router.use('/businesses', createBusinessRouter());
  router.use('/users', createUserRouter());
  return router;
}
