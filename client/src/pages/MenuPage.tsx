import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { listCategories, listMenu } from '../api/menu';
import { MenuItemCard } from '../features/menu/MenuItemCard';
import { MenuSkeleton } from '../features/menu/MenuSkeleton';
import {
  PAGE_SIZE,
  SEARCH_DEBOUNCE_MS,
  applyFilterPatch,
  normalizeSearch,
  parseFilters,
  withPage,
} from '../features/menu/menuFilters';

export function MenuPage() {
  const [params, setParams] = useSearchParams();
  const filters = parseFilters(params);

  const categories = useQuery({ queryKey: ['menu', 'categories'], queryFn: listCategories });
  const menu = useQuery({
    queryKey: ['menu', 'list', filters],
    queryFn: () =>
      listMenu({
        category: filters.category || undefined,
        veg: filters.veg || undefined,
        q: filters.q || undefined,
        page: filters.page,
        limit: PAGE_SIZE,
      }),
    // Keep showing the old results while the next page/filter loads (no flash of skeletons).
    placeholderData: keepPreviousData,
  });

  // --- Search box -------------------------------------------------------------------------
  // `text` is what the user typed; the URL only gets the debounced, normalised value.
  const [text, setText] = useState(filters.q);
  const [seenQ, setSeenQ] = useState(filters.q);
  if (seenQ !== filters.q) {
    // The URL's search changed. If it was not our own debounced update (e.g. the browser Back
    // button), show it in the box.
    setSeenQ(filters.q);
    if (normalizeSearch(text) !== filters.q) setText(filters.q);
  }

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const handleSearchChange = (value: string) => {
    setText(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      // replace: typing should not fill the Back button history.
      setParams((prev) => applyFilterPatch(prev, { q: normalizeSearch(value) }), { replace: true });
    }, SEARCH_DEBOUNCE_MS);
  };

  const hasFilters = Boolean(filters.category || filters.veg || filters.q);
  const clearFilters = () => {
    clearTimeout(timer.current);
    setText('');
    setParams(new URLSearchParams());
  };

  // --- Rendering ----------------------------------------------------------------------------
  const data = menu.data;
  // Defensive: unavailable items must never reach a customer, even if the API sent one.
  const items = data?.data.filter((item) => item.isAvailable) ?? [];
  const total = data?.meta.total ?? 0;
  const totalPages = data?.meta.totalPages ?? 1;
  const showHint = text.trim().length === 1;

  return (
    <section>
      <h1 className="text-2xl font-semibold">Menu</h1>

      <div className="mt-4 space-y-4">
        <div>
          <label htmlFor="menu-search" className="block text-sm font-medium">
            Search the menu
          </label>
          <input
            id="menu-search"
            type="search"
            value={text}
            onChange={(e) => handleSearchChange(e.target.value)}
            maxLength={50}
            aria-describedby={showHint ? 'menu-search-hint' : undefined}
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 sm:max-w-sm"
          />
          {showHint && (
            <p id="menu-search-hint" className="mt-1 text-sm text-gray-600">
              Type at least 2 characters to search.
            </p>
          )}
        </div>

        <div role="group" aria-label="Filter by category" className="flex flex-wrap gap-2">
          <CategoryButton
            label="All"
            pressed={filters.category === ''}
            onClick={() => setParams((prev) => applyFilterPatch(prev, { category: '' }))}
          />
          {categories.data?.map((c) => (
            <CategoryButton
              key={c.category}
              label={`${c.category} (${c.count})`}
              pressed={filters.category === c.category}
              onClick={() => setParams((prev) => applyFilterPatch(prev, { category: c.category }))}
            />
          ))}
        </div>

        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={filters.veg}
            onChange={(e) => setParams((prev) => applyFilterPatch(prev, { veg: e.target.checked }))}
          />
          Vegetarian only
        </label>
      </div>

      {/* Announced to screen readers whenever the result count changes. */}
      <p aria-live="polite" aria-atomic="true" className="mt-4 min-h-5 text-sm text-gray-600">
        {data ? `${total} ${total === 1 ? 'item' : 'items'} found` : ''}
      </p>

      <div className="mt-2">
        {menu.isPending && <MenuSkeleton />}

        {menu.isError && !data && (
          <div role="alert" className="rounded-md border border-red-600 bg-red-50 p-4 text-red-900">
            <p className="font-medium">We couldn’t load the menu.</p>
            <button
              type="button"
              onClick={() => void menu.refetch()}
              className="mt-2 rounded-md bg-red-700 px-3 py-2 text-sm font-medium text-white"
            >
              Try again
            </button>
          </div>
        )}

        {data && items.length === 0 && (
          <div className="rounded-md border border-gray-200 bg-white p-6 text-center">
            <p className="font-medium">No items match your filters.</p>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-3 rounded-md border border-gray-400 px-3 py-2 text-sm font-medium"
              >
                Clear filters
              </button>
            )}
          </div>
        )}

        {data && items.length > 0 && (
          <ul
            aria-busy={menu.isPlaceholderData}
            className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 ${menu.isPlaceholderData ? 'opacity-60' : ''}`}
          >
            {items.map((item) => (
              <MenuItemCard key={item.id} item={item} />
            ))}
          </ul>
        )}
      </div>

      {data && totalPages > 1 && (
        <nav aria-label="Menu pages" className="mt-6 flex items-center justify-center gap-4">
          <button
            type="button"
            disabled={filters.page <= 1}
            onClick={() => setParams((prev) => withPage(prev, filters.page - 1))}
            className="rounded-md border border-gray-400 px-3 py-2 text-sm font-medium disabled:opacity-50"
          >
            Previous page
          </button>
          <span className="text-sm">
            Page {data.meta.page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={filters.page >= totalPages}
            onClick={() => setParams((prev) => withPage(prev, filters.page + 1))}
            className="rounded-md border border-gray-400 px-3 py-2 text-sm font-medium disabled:opacity-50"
          >
            Next page
          </button>
        </nav>
      )}
    </section>
  );
}

function CategoryButton({
  label,
  pressed,
  onClick,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`rounded-full border px-4 py-2 text-sm font-medium ${
        pressed ? 'border-orange-700 bg-orange-700 text-white' : 'border-gray-400 bg-white'
      }`}
    >
      {label}
    </button>
  );
}
