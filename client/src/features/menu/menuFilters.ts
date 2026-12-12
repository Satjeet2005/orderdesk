export const PAGE_SIZE = 12;
export const MIN_SEARCH_LENGTH = 2;
export const SEARCH_DEBOUNCE_MS = 300;

export interface MenuFilters {
  category: string;
  veg: boolean;
  q: string;
  page: number;
}

// A search shorter than 2 characters is "no search": it is never sent to the API.
export function normalizeSearch(text: string): string {
  const trimmed = text.trim().slice(0, 50);
  return trimmed.length >= MIN_SEARCH_LENGTH ? trimmed : '';
}

// The URL is the source of truth for filters, so it is read defensively: anything odd in a
// pasted link falls back to a default instead of breaking the page.
export function parseFilters(params: URLSearchParams): MenuFilters {
  const page = Number.parseInt(params.get('page') ?? '', 10);
  return {
    category: (params.get('category') ?? '').trim().slice(0, 40),
    veg: params.get('veg') === 'true',
    q: normalizeSearch(params.get('q') ?? ''),
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

type FilterPatch = Partial<Omit<MenuFilters, 'page'>>;

// Applies a filter change to the current params. Any filter change goes back to page 1.
export function applyFilterPatch(prev: URLSearchParams, patch: FilterPatch): URLSearchParams {
  const next = new URLSearchParams(prev);
  const set = (key: string, value: string) => (value ? next.set(key, value) : next.delete(key));
  if (patch.category !== undefined) set('category', patch.category);
  if (patch.veg !== undefined) set('veg', patch.veg ? 'true' : '');
  if (patch.q !== undefined) set('q', patch.q);
  next.delete('page');
  return next;
}

export function withPage(prev: URLSearchParams, page: number): URLSearchParams {
  const next = new URLSearchParams(prev);
  if (page <= 1) next.delete('page');
  else next.set('page', String(page));
  return next;
}
