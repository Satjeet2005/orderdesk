import mongoose from 'mongoose';
import { MenuItem } from '../../src/models/MenuItem.js';
import { Order } from '../../src/models/Order.js';

let counter = 0;

export function createItem(overrides = {}) {
  counter += 1;
  return MenuItem.create({
    name: `Item ${counter}`,
    category: 'Mains',
    price: 10000,
    ...overrides,
  });
}

export const validOrderInput = (item, overrides = {}) => ({
  customerId: new mongoose.Types.ObjectId(),
  items: [{ menuItemId: item._id, nameSnapshot: item.name, priceSnapshot: item.price, qty: 2 }],
  total: item.price * 2,
  idempotencyKey: `key-${Math.random().toString(36).slice(2, 12)}`,
  ...overrides,
});

export const createOrderFor = (item, overrides = {}) =>
  Order.create(validOrderInput(item, overrides));
