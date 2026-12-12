import { asyncHandler } from '../utils/asyncHandler.js';
import * as orderService from '../services/orderService.js';

export const create = asyncHandler(async (req, res) => {
  const { order, created } = await orderService.createOrder({
    customerId: req.user.id,
    idempotencyKey: req.validatedHeaders['idempotency-key'],
    ...req.body,
  });
  // 201 the first time, 200 when the same key returns the existing order.
  res.status(created ? 201 : 200).json(order);
});

export const mine = asyncHandler(async (req, res) => {
  res.json(await orderService.listMyOrders(req.user.id, req.query));
});

export const getOne = asyncHandler(async (req, res) => {
  res.json(await orderService.getOrder(req.params.id, req.user));
});

export const cancel = asyncHandler(async (req, res) => {
  res.json(await orderService.cancelOrder(req.params.id, req.user));
});
