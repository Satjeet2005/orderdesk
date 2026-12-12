import type { InternalAxiosRequestConfig } from 'axios';
import type { MenuItem } from '../types/api';
import type { FakeHandler } from './fakeApi';

export const item = (over: Partial<MenuItem> & Pick<MenuItem, 'id' | 'name'>): MenuItem => ({
  category: 'Mains',
  price: 10000,
  isVeg: true,
  isAvailable: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

export const CATALOGUE: MenuItem[] = [
  item({
    id: 'a1',
    name: 'Paneer Tikka Wrap',
    category: 'Wraps',
    price: 17900,
    isVeg: true,
    description: 'Paneer and mint',
  }),
  item({ id: 'a2', name: 'Chicken Tikka Wrap', category: 'Wraps', price: 19900, isVeg: false }),
  item({ id: 'a3', name: 'Masala Chai', category: 'Drinks', price: 6000, isVeg: true }),
  item({ id: 'a4', name: 'Butter Chicken', category: 'Mains', price: 34900, isVeg: false }),
];

export type MenuParams = {
  category?: string;
  veg?: boolean;
  q?: string;
  page?: number;
  limit?: number;
  available?: string;
};

// Behaves like the real GET /menu for guests and customers: hides unavailable items, filters,
// then paginates. `onRequest` records the params each call was made with.
export function menuHandlers(
  all: MenuItem[],
  onRequest: (params: MenuParams) => void = () => undefined,
  wrap: (params: MenuParams, respond: () => ReturnType<FakeHandler>) => ReturnType<FakeHandler> = (
    _p,
    r,
  ) => r(),
): Record<string, FakeHandler> {
  const visible = all.filter((i) => i.isAvailable);
  return {
    'GET /menu': (config: InternalAxiosRequestConfig) => {
      const params = (config.params ?? {}) as MenuParams;
      onRequest(params);
      return wrap(params, () => {
        const needle = params.q?.toLowerCase();
        const matching = visible.filter(
          (i) =>
            (!params.category || i.category === params.category) &&
            (params.veg === undefined || i.isVeg === params.veg) &&
            (!needle || i.name.toLowerCase().includes(needle)),
        );
        const limit = params.limit ?? 20;
        const page = params.page ?? 1;
        return {
          status: 200,
          data: {
            data: matching.slice((page - 1) * limit, page * limit),
            meta: {
              page,
              limit,
              total: matching.length,
              totalPages: Math.ceil(matching.length / limit),
            },
          },
        };
      });
    },
    'GET /menu/categories': () => {
      const counts = new Map<string, number>();
      visible.forEach((i) => counts.set(i.category, (counts.get(i.category) ?? 0) + 1));
      const data = [...counts].sort().map(([category, count]) => ({ category, count }));
      return { status: 200, data: { data } };
    },
  };
}
