import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { AppError } from '../utils/AppError.js';
import { buildMeta, skipFor } from '../utils/pagination.js';

const canSeeUnavailable = (role) => role === 'staff' || role === 'owner';
const notFound = () => new AppError('NOT_FOUND', 'Menu item not found');

// Guests and customers always get the public view, whatever `available` they pass (no error).
function availabilityFilter(requested, role) {
  if (!canSeeUnavailable(role)) return { isAvailable: true };
  if (requested === 'all') return {};
  if (requested === 'false') return { isAvailable: false };
  return { isAvailable: true };
}

// User text becomes a literal pattern: every regex metacharacter is escaped.
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const toMenuItemDto = (item) => ({
  id: item._id.toString(),
  name: item.name,
  description: item.description,
  category: item.category,
  price: item.price,
  isVeg: item.isVeg,
  isAvailable: item.isAvailable,
  imageUrl: item.imageUrl,
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
});

export async function listMenu(query, role) {
  const filter = availabilityFilter(query.available, role);
  if (query.category) filter.category = query.category;
  if (query.veg !== undefined) filter.isVeg = query.veg;
  if (query.q) {
    const pattern = new RegExp(escapeRegex(query.q), 'i');
    filter.$or = [{ name: pattern }, { description: pattern }];
  }

  const [items, total] = await Promise.all([
    MenuItem.find(filter)
      .sort({ category: 1, name: 1, _id: 1 })
      .skip(skipFor(query))
      .limit(query.limit)
      .lean(),
    MenuItem.countDocuments(filter),
  ]);
  return { data: items.map(toMenuItemDto), meta: buildMeta({ ...query, total }) };
}

export async function listCategories(query, role) {
  const rows = await MenuItem.aggregate([
    { $match: availabilityFilter(query.available, role) },
    { $group: { _id: '$category', count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
    { $project: { _id: 0, category: '$_id', count: 1 } },
  ]);
  return { data: rows };
}

export async function getMenuItem(id, role) {
  const item = await MenuItem.findById(id).lean();
  // Unavailable items are hidden from the public as if they did not exist.
  if (!item || (!item.isAvailable && !canSeeUnavailable(role))) throw notFound();
  return toMenuItemDto(item);
}

export async function createMenuItem(input) {
  const item = await MenuItem.create(input);
  return toMenuItemDto(item);
}

export async function updateMenuItem(id, changes) {
  const set = {};
  const unset = {};
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) unset[key] = 1;
    else set[key] = value;
  }
  const update = {};
  if (Object.keys(set).length > 0) update.$set = set;
  if (Object.keys(unset).length > 0) update.$unset = unset;

  const item = await MenuItem.findByIdAndUpdate(id, update, {
    new: true,
    runValidators: true,
  }).lean();
  if (!item) throw notFound();
  return toMenuItemDto(item);
}

// Items that appear in any order are only hidden: past orders keep pointing at them.
// Otherwise the item is removed for real.
export async function deleteMenuItem(id) {
  const item = await MenuItem.findById(id).select('_id');
  if (!item) throw notFound();

  const usedInOrder = await Order.exists({ 'items.menuItemId': item._id });
  if (usedInOrder) {
    await MenuItem.updateOne({ _id: item._id }, { isAvailable: false });
  } else {
    await MenuItem.deleteOne({ _id: item._id });
  }
}
