import { asyncHandler } from '../utils/asyncHandler.js';
import * as users from '../services/userService.js';

export const list = asyncHandler(async (req, res) => {
  res.json(await users.listUsers(req.user, req.query));
});

export const create = asyncHandler(async (req, res) => {
  // The temporary password is in this response only. Never cache it.
  res.set('Cache-Control', 'no-store');
  res.status(201).json(await users.createUser(req.user, req.body));
});

export const deactivate = asyncHandler(async (req, res) => {
  res.json({ user: await users.deactivateUser(req.user, req.params.id) });
});
