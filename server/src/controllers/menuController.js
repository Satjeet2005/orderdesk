import { asyncHandler } from '../utils/asyncHandler.js';
import * as menuService from '../services/menuService.js';

export const list = asyncHandler(async (req, res) => {
  res.json(await menuService.listMenu(req.query, req.user?.role));
});

export const categories = asyncHandler(async (req, res) => {
  res.json(await menuService.listCategories(req.query, req.user?.role));
});

export const getOne = asyncHandler(async (req, res) => {
  res.json(await menuService.getMenuItem(req.params.id, req.user?.role));
});

export const create = asyncHandler(async (req, res) => {
  res.status(201).json(await menuService.createMenuItem(req.body));
});

export const update = asyncHandler(async (req, res) => {
  res.json(await menuService.updateMenuItem(req.params.id, req.body));
});

export const remove = asyncHandler(async (req, res) => {
  await menuService.deleteMenuItem(req.params.id);
  res.status(204).end();
});
