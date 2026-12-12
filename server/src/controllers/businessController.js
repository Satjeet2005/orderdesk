import { asyncHandler } from '../utils/asyncHandler.js';
import * as businesses from '../services/businessService.js';

export const list = asyncHandler(async (req, res) => {
  res.json(await businesses.listBusinesses(req.user, req.query));
});

export const create = asyncHandler(async (req, res) => {
  res.status(201).json({ business: await businesses.createBusiness(req.user, req.body) });
});

export const get = asyncHandler(async (req, res) => {
  res.json({ business: await businesses.getBusiness(req.user, req.params.id) });
});

export const update = asyncHandler(async (req, res) => {
  res.json({ business: await businesses.updateBusiness(req.user, req.params.id, req.body) });
});

export const archive = asyncHandler(async (req, res) => {
  res.json({ business: await businesses.archiveBusiness(req.user, req.params.id) });
});
