import { z } from 'zod';
import { paginationShape } from './common.js';

function isHttpUrl(value) {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

const name = z.string().trim().min(2).max(80);
const description = z.string().trim().max(300);
const category = z.string().trim().min(2).max(40);
// Integer paise. The upper bound (₹1,00,000) just guards against typos.
const price = z.number().int().min(1).max(10_000_000);
// http(s) only: blocks javascript:, data:, file: and similar.
const imageUrl = z.string().trim().max(500).refine(isHttpUrl, 'imageUrl must be an http(s) URL');

const availability = z.enum(['true', 'false', 'all']);

export const listQuery = z.strictObject({
  ...paginationShape,
  category: category.optional(),
  veg: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  // Under 2 characters is rejected (400): too broad to be a useful search.
  q: z.string().trim().min(2).max(50).optional(),
  available: availability.optional(),
});

export const categoriesQuery = z.strictObject({ available: availability.optional() });

export const createBody = z.strictObject({
  name,
  description: description.optional(),
  category,
  price,
  isVeg: z.boolean().optional(),
  isAvailable: z.boolean().optional(),
  imageUrl: imageUrl.optional(),
});

// Partial and strict. null on description/imageUrl clears the field.
export const updateBody = z
  .strictObject({
    name: name.optional(),
    description: description.nullable().optional(),
    category: category.optional(),
    price: price.optional(),
    isVeg: z.boolean().optional(),
    isAvailable: z.boolean().optional(),
    imageUrl: imageUrl.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'At least one field is required');
