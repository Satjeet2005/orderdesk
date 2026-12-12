import mongoose from 'mongoose';

export const ORDER_STATUSES = ['pending', 'preparing', 'ready', 'delivered', 'cancelled'];

const isInt = { validator: Number.isInteger, message: '{PATH} must be an integer' };

// Name and price are copied at order time so later menu edits never change past orders.
const orderItemSchema = new mongoose.Schema(
  {
    menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem', required: true },
    nameSnapshot: { type: String, required: true },
    priceSnapshot: { type: Number, required: true, min: 1, validate: isInt },
    qty: { type: Number, required: true, min: 1, max: 20, validate: isInt },
  },
  { _id: false },
);

const statusHistorySchema = new mongoose.Schema(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    at: { type: Date, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false },
);

const orderSchema = new mongoose.Schema(
  {
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    items: {
      type: [orderItemSchema],
      validate: { validator: (v) => v.length >= 1, message: 'An order needs at least one item' },
    },
    // Integer paise, always computed on the server.
    total: { type: Number, required: true, min: 1, validate: isInt },
    status: { type: String, enum: ORDER_STATUSES, default: 'pending' },
    statusHistory: { type: [statusHistorySchema], default: [] },
    readyAt: { type: Date },
    idempotencyKey: { type: String, required: true, minlength: 8, maxlength: 64 },
    paymentStatus: { type: String, enum: ['paid_mock'], default: 'paid_mock' },
    notes: { type: String, trim: true, maxlength: 200 },
    // Optimistic concurrency: incremented on every status change.
    version: { type: Number, default: 0 },
  },
  { timestamps: true },
);

// One order per (customer, key): a retried request can never create a duplicate.
orderSchema.index({ customerId: 1, idempotencyKey: 1 }, { unique: true });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ customerId: 1, createdAt: -1 });
orderSchema.index({ createdAt: 1 });
// Lets menu delete check "is this item in any order?" without scanning every order.
orderSchema.index({ 'items.menuItemId': 1 });

export const Order = mongoose.model('Order', orderSchema);
