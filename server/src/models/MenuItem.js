import mongoose from 'mongoose';

const menuItemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 300 },
    category: { type: String, required: true, trim: true, minlength: 2, maxlength: 40 },
    // Integer paise (24900 = ₹249.00). Money is never stored as a float.
    price: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'price must be an integer (paise)' },
    },
    isVeg: { type: Boolean, default: true },
    isAvailable: { type: Boolean, default: true },
    imageUrl: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true },
);

menuItemSchema.index({ category: 1, isAvailable: 1 });
menuItemSchema.index({ name: 'text', description: 'text' });

export const MenuItem = mongoose.model('MenuItem', menuItemSchema);
