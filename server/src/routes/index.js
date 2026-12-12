import { Router } from 'express';
import { createAuthRouter } from './authRoutes.js';
import { createMenuRouter } from './menuRoutes.js';
import { createOrderRouter } from './orderRoutes.js';

export function createApiRouter({ authLimiter }) {
  const router = Router();
  router.use('/auth', authLimiter, createAuthRouter());
  router.use('/menu', createMenuRouter());
  router.use('/orders', createOrderRouter());
  return router;
}
