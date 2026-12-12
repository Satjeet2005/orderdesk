import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Order } from '../src/models/Order.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createUserWithRole } from './helpers/auth.js';
import { createItem, createOrderFor } from './helpers/menu.js';

const app = createApp();
let owner, staff, customer;

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  owner = await createUserWithRole('owner');
  staff = await createUserWithRole('staff');
  customer = await createUserWithRole('customer');
});

const get = (path, who) => {
  const req = request(app).get(`/api/v1/menu${path}`);
  return who ? req.set('Authorization', who.authHeader) : req;
};
const names = (res) => res.body.data.map((i) => i.name);

async function seedCatalogue() {
  await createItem({ name: 'Paneer Wrap', category: 'Wraps', isVeg: true, description: 'Spicy' });
  await createItem({ name: 'Chicken Wrap', category: 'Wraps', isVeg: false });
  await createItem({ name: 'Masala Chai', category: 'Drinks', isVeg: true });
  await createItem({ name: 'Old Special', category: 'Mains', isAvailable: false });
  await createItem({ name: 'Retired Shake', category: 'Retired', isAvailable: false });
}

describe('GET /menu: availability visibility', () => {
  beforeEach(seedCatalogue);

  it('returns { data, meta } with clean item DTOs and hides unavailable items from guests', async () => {
    const res = await get('');
    expect(res.status).toBe(200);
    expect(names(res).sort()).toEqual(['Chicken Wrap', 'Masala Chai', 'Paneer Wrap']);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 3, totalPages: 1 });
    const item = res.body.data[0];
    expect(item).toHaveProperty('id');
    expect(item).not.toHaveProperty('_id');
    expect(item).not.toHaveProperty('__v');
  });

  it('available=all gives guests and customers the normal public view (no error)', async () => {
    for (const who of [undefined, customer]) {
      const res = await get('?available=all', who);
      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(3);
      expect(names(res)).not.toContain('Old Special');
    }
  });

  it('available=false is also ignored for guests and customers', async () => {
    const res = await get('?available=false', customer);
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(3);
  });

  it('staff and owner can pass available=all (everything) or available=false (hidden only)', async () => {
    for (const who of [staff, owner]) {
      const all = await get('?available=all', who);
      expect(all.body.meta.total).toBe(5);
      expect(names(all)).toContain('Old Special');

      const hidden = await get('?available=false', who);
      expect(names(hidden).sort()).toEqual(['Old Special', 'Retired Shake']);
    }
  });

  it('staff without the parameter still get the public view by default', async () => {
    const res = await get('', staff);
    expect(res.body.meta.total).toBe(3);
  });

  it('rejects an unknown available value and unknown query keys', async () => {
    expect((await get('?available=maybe')).status).toBe(400);
    expect((await get('?sort=price')).status).toBe(400);
  });
});

describe('GET /menu: filters', () => {
  beforeEach(seedCatalogue);

  it('filters by category and veg, and combines them', async () => {
    expect(names(await get('?category=Wraps')).sort()).toEqual(['Chicken Wrap', 'Paneer Wrap']);
    expect(names(await get('?veg=false'))).toEqual(['Chicken Wrap']);
    expect(names(await get('?veg=true')).sort()).toEqual(['Masala Chai', 'Paneer Wrap']);
    expect(names(await get('?category=Wraps&veg=true'))).toEqual(['Paneer Wrap']);
    expect((await get('?veg=yes')).status).toBe(400);
  });

  it('searches name and description, case-insensitively, by partial text', async () => {
    expect(names(await get('?q=PANEER'))).toEqual(['Paneer Wrap']);
    expect(names(await get('?q=pane'))).toEqual(['Paneer Wrap']);
    expect(names(await get('?q=spicy'))).toEqual(['Paneer Wrap']);
    expect(names(await get('?q=wrap')).sort()).toEqual(['Chicken Wrap', 'Paneer Wrap']);
  });

  it('rejects a search shorter than 2 characters with 400', async () => {
    for (const q of ['a', ' a ', '']) {
      const res = await get(`?q=${encodeURIComponent(q)}`);
      expect(res.status, JSON.stringify(q)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('treats regex metacharacters as plain text: no 500, no accidental match-all', async () => {
    await createItem({ name: 'Mango (Sweet) Lassi', category: 'Drinks' });
    const hostile = [
      '.*',
      '((',
      '[a-',
      '\\\\',
      '+++',
      '$$',
      'a{2',
      '(?=x)',
      '^^',
      '||',
      '.+?',
      'a**',
    ];
    for (const q of hostile) {
      const res = await get(`?q=${encodeURIComponent(q)}`);
      expect(res.status, q).toBe(200);
      expect(res.body.data, q).toEqual([]); // literal text matches nothing here
    }
    // Escaped text still matches literally.
    expect(names(await get(`?q=${encodeURIComponent('(Sweet)')}`))).toEqual([
      'Mango (Sweet) Lassi',
    ]);
  });

  it('rejects NoSQL operator injection in query keys', async () => {
    expect((await get('?category[$ne]=x')).status).toBe(400);
    expect((await get('?q[$regex]=.*')).status).toBe(400);
    expect((await get('?category=a&category=b')).status).toBe(400);
  });
});

describe('GET /menu: pagination', () => {
  it('returns the right slice and meta', async () => {
    for (let i = 1; i <= 5; i++) await createItem({ name: `Dish ${i}` });
    const res = await get('?limit=2&page=2');
    expect(names(res)).toEqual(['Dish 3', 'Dish 4']);
    expect(res.body.meta).toEqual({ page: 2, limit: 2, total: 5, totalPages: 3 });
  });

  it('a page past the end is an empty list with correct meta, not an error', async () => {
    for (let i = 1; i <= 3; i++) await createItem({ name: `Dish ${i}` });
    const res = await get('?page=99&limit=2');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.meta).toEqual({ page: 99, limit: 2, total: 3, totalPages: 2 });
  });

  it('caps limit at 100 and reports the limit actually used', async () => {
    await MenuItem.insertMany(
      Array.from({ length: 105 }, (_, i) => ({
        name: `Bulk ${String(i).padStart(3, '0')}`,
        category: 'Mains',
        price: 100,
      })),
    );
    const res = await get('?limit=500');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(100);
    expect(res.body.meta).toEqual({ page: 1, limit: 100, total: 105, totalPages: 2 });
  });

  it('rejects non-positive or non-numeric paging values', async () => {
    for (const qs of ['?limit=0', '?page=0', '?limit=abc', '?page=-1', '?limit=1.5']) {
      expect((await get(qs)).status, qs).toBe(400);
    }
  });
});

describe('GET /menu/categories', () => {
  beforeEach(seedCatalogue);

  it('counts only available items for the public and omits all-unavailable categories', async () => {
    const res = await get('/categories');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { category: 'Drinks', count: 1 },
      { category: 'Wraps', count: 2 },
    ]);
  });

  it('guests and customers cannot widen it with available=all', async () => {
    const res = await get('/categories?available=all', customer);
    expect(res.body.data.map((c) => c.category)).toEqual(['Drinks', 'Wraps']);
  });

  it('staff can include unavailable items with available=all', async () => {
    const res = await get('/categories?available=all', staff);
    expect(res.body.data).toEqual([
      { category: 'Drinks', count: 1 },
      { category: 'Mains', count: 1 },
      { category: 'Retired', count: 1 },
      { category: 'Wraps', count: 2 },
    ]);
  });
});

describe('GET /menu/:id', () => {
  it('returns an item, 404 for missing, 400 for a malformed id', async () => {
    const item = await createItem({ name: 'Samosa' });
    const ok = await get(`/${item._id}`);
    expect(ok.status).toBe(200);
    expect(ok.body.name).toBe('Samosa');
    expect((await get('/64b7f0f0f0f0f0f0f0f0f0f0')).status).toBe(404);
    expect((await get('/not-an-id')).status).toBe(400);
  });

  it('hides an unavailable item from the public (404) but not from staff', async () => {
    const item = await createItem({ isAvailable: false });
    expect((await get(`/${item._id}`)).status).toBe(404);
    expect((await get(`/${item._id}`, customer)).status).toBe(404);
    expect((await get(`/${item._id}`, staff)).status).toBe(200);
  });
});

describe('POST /menu', () => {
  const valid = { name: 'Veg Thali', category: 'Mains', price: 24900 };
  const post = (body, who = owner) => {
    const req = request(app).post('/api/v1/menu').send(body);
    return who ? req.set('Authorization', who.authHeader) : req;
  };

  it('lets the owner create an item with defaults', async () => {
    const res = await post(valid);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ...valid, isVeg: true, isAvailable: true });
    expect(await MenuItem.countDocuments()).toBe(1);
  });

  it('401 for guests, 403 for staff and customers', async () => {
    expect((await post(valid, null)).status).toBe(401);
    expect((await post(valid, staff)).status).toBe(403);
    expect((await post(valid, customer)).status).toBe(403);
    expect(await MenuItem.countDocuments()).toBe(0);
  });

  it('requires price to be an integer number of paise >= 1', async () => {
    for (const price of [0, -5, 12.5, '24900', null, NaN, 10_000_001]) {
      expect((await post({ ...valid, price })).status, String(price)).toBe(400);
    }
    expect((await post({ name: valid.name, category: valid.category })).status).toBe(400);
  });

  it('accepts only http(s) image URLs', async () => {
    expect((await post({ ...valid, imageUrl: 'https://cdn.example.com/a.jpg' })).status).toBe(201);
    for (const imageUrl of [
      'javascript:alert(1)',
      'ftp://x.com/a.jpg',
      'data:text/html,hi',
      'nope',
    ]) {
      expect((await post({ ...valid, imageUrl })).status, imageUrl).toBe(400);
    }
  });

  it('rejects unknown fields and bad lengths', async () => {
    expect((await post({ ...valid, _id: '64b7f0f0f0f0f0f0f0f0f0f0' })).status).toBe(400);
    expect((await post({ ...valid, role: 'owner' })).status).toBe(400);
    expect((await post({ ...valid, name: 'x' })).status).toBe(400);
    expect((await post({ ...valid, description: 'd'.repeat(301) })).status).toBe(400);
  });
});

describe('PATCH /menu/:id', () => {
  const patch = (id, body, who = owner) => {
    const req = request(app).patch(`/api/v1/menu/${id}`).send(body);
    return who ? req.set('Authorization', who.authHeader) : req;
  };

  it('updates only the given fields (partial)', async () => {
    const item = await createItem({ name: 'Dosa', price: 12000, description: 'Crispy' });
    const res = await patch(item._id, { price: 13000 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Dosa', price: 13000, description: 'Crispy' });
  });

  it('can toggle availability and clear optional fields with null', async () => {
    const item = await createItem({ description: 'Crispy', imageUrl: 'https://x.com/a.jpg' });
    const res = await patch(item._id, { isAvailable: false, description: null, imageUrl: null });
    expect(res.status).toBe(200);
    expect(res.body.isAvailable).toBe(false);
    expect(res.body).not.toHaveProperty('description');
    expect(res.body).not.toHaveProperty('imageUrl');
  });

  it('is strict: unknown fields, an empty body and invalid values are rejected', async () => {
    const item = await createItem();
    expect((await patch(item._id, { color: 'red' })).status).toBe(400);
    expect((await patch(item._id, { createdAt: '2020-01-01' })).status).toBe(400);
    expect((await patch(item._id, {})).status).toBe(400);
    expect((await patch(item._id, { price: 0 })).status).toBe(400);
    expect((await patch(item._id, { price: 99.9 })).status).toBe(400);
    expect((await patch(item._id, { imageUrl: 'javascript:alert(1)' })).status).toBe(400);
    expect((await patch(item._id, { price: { $gt: 0 } })).status).toBe(400);
  });

  it('401 guest, 403 staff/customer, 404 missing, 400 bad id', async () => {
    const item = await createItem();
    expect((await patch(item._id, { price: 500 }, null)).status).toBe(401);
    expect((await patch(item._id, { price: 500 }, staff)).status).toBe(403);
    expect((await patch(item._id, { price: 500 }, customer)).status).toBe(403);
    expect((await patch('64b7f0f0f0f0f0f0f0f0f0f0', { price: 500 })).status).toBe(404);
    expect((await patch('bad', { price: 500 })).status).toBe(400);
    expect((await MenuItem.findById(item._id)).price).toBe(10000);
  });
});

describe('DELETE /menu/:id', () => {
  const del = (id, who = owner) => {
    const req = request(app).delete(`/api/v1/menu/${id}`);
    return who ? req.set('Authorization', who.authHeader) : req;
  };

  it('hard-deletes an item that appears in no order (204)', async () => {
    const item = await createItem();
    const res = await del(item._id);
    expect(res.status).toBe(204);
    expect(await MenuItem.findById(item._id)).toBeNull();
  });

  it('soft-deletes an item that appears in an order (204) and keeps the order intact', async () => {
    const item = await createItem({ name: 'Butter Naan', price: 4500 });
    const order = await createOrderFor(item);

    const res = await del(item._id);
    expect(res.status).toBe(204);

    const stillThere = await MenuItem.findById(item._id);
    expect(stillThere).not.toBeNull();
    expect(stillThere.isAvailable).toBe(false);
    const savedOrder = await Order.findById(order._id);
    expect(savedOrder.items[0].nameSnapshot).toBe('Butter Naan');
    expect(savedOrder.items[0].priceSnapshot).toBe(4500);
    // And it is now hidden from the public menu.
    expect((await get(`/${item._id}`)).status).toBe(404);
  });

  it('only counts orders for that item: a different item is still hard-deleted', async () => {
    const ordered = await createItem();
    const unordered = await createItem();
    await createOrderFor(ordered);
    expect((await del(unordered._id)).status).toBe(204);
    expect(await MenuItem.findById(unordered._id)).toBeNull();
    expect(await MenuItem.findById(ordered._id)).not.toBeNull();
  });

  it('401 guest, 403 staff/customer (item untouched), 404 missing, 400 bad id', async () => {
    const item = await createItem();
    expect((await del(item._id, null)).status).toBe(401);
    expect((await del(item._id, staff)).status).toBe(403);
    expect((await del(item._id, customer)).status).toBe(403);
    expect((await del('64b7f0f0f0f0f0f0f0f0f0f0')).status).toBe(404);
    expect((await del('bad')).status).toBe(400);
    expect(await MenuItem.findById(item._id)).not.toBeNull();
  });
});
