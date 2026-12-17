import { asyncHandler } from '../utils/asyncHandler.js';
import * as integrations from '../services/integrationService.js';

export const get = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ meta: await integrations.getMetaSettings(req.user, req.params.id) });
});
export const rotate = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store'); // the one response that carries the secret
  res.json({ meta: await integrations.rotateMetaSecret(req.user, req.params.id) });
});
export const simulate = asyncHandler(async (req, res) => {
  res
    .status(201)
    .json({ result: await integrations.simulateMetaLead(req.user, req.params.id, req.body) });
});
