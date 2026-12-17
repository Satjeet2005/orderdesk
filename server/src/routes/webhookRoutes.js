import express, { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  rejected,
  SIGNATURE_HEADER,
  verifyAndIngestMetaWebhook,
  verifyHandshake,
} from '../services/metaWebhook.js';
import { defineRoute, publicRoute } from './routeMeta.js';

// Mounted BEFORE the app's JSON parser (see app.js): the signature covers the exact bytes that were
// sent, so this router reads the body itself, as raw bytes, and nothing else on the API does.
export const WEBHOOK_BODY_LIMIT = '64kb';

export function createWebhookRouter({ limiter }) {
  const router = Router();
  const raw = express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT });

  defineRoute(
    router,
    'get',
    '/meta-sim/:businessId',
    publicRoute(),
    limiter,
    asyncHandler(async (req, res) => {
      const challenge = await verifyHandshake(req.params.businessId, req.query);
      res.status(200).type('text/plain').send(challenge);
    }),
  );
  defineRoute(
    router,
    'post',
    '/meta-sim/:businessId',
    publicRoute(),
    limiter,
    raw,
    asyncHandler(async (req, res) => {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const headers = { [SIGNATURE_HEADER]: req.get(SIGNATURE_HEADER) };
      try {
        await verifyAndIngestMetaWebhook(body, headers, req.params.businessId);
      } catch (err) {
        throw err?.code === 'UNAUTHENTICATED' ? err : rejected(); // an internal error must not look different
      }
      res.status(200).json({ ok: true });
    }),
  );
  return router;
}
