import { Router } from 'express';
import { createAuthRouter } from './authRoutes.js';

export function createApiRouter({ authLimiter }) {
  const router = Router();
  router.use('/auth', authLimiter, createAuthRouter());
  return router;
}
