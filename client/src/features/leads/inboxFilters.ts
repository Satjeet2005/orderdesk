import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DEFAULT_FILTERS, type LeadFilters } from './api';
import { SOURCES, STATUSES, type LeadSource, type LeadStatus } from './types';

const SORTS = ['newest', 'hot', 'oldest_awaiting'] as const;
const SPAMS = ['hide', 'include', 'only'] as const;
const ID = /^[a-f\d]{24}$/i;

const pickMany = <T extends string>(values: string[], allowed: readonly T[]): T[] =>
  [...new Set(values)].filter((v): v is T => (allowed as readonly string[]).includes(v));

// The URL holds only filter VALUES (status, source, assignee id, flags, a search term). Anything
// unrecognised is ignored, so a hand-edited link cannot inject anything. Never a phone or email
// in a path: the search term is a query parameter and the API gets it as `q`.
export function filtersFromParams(params: URLSearchParams): LeadFilters {
  const sort = params.get('sort');
  const spam = params.get('spam');
  const assignee = params.get('assignee') ?? '';
  return {
    status: pickMany<LeadStatus>(params.getAll('status'), STATUSES),
    source: pickMany<LeadSource>(params.getAll('source'), SOURCES),
    assignee: assignee === 'unassigned' || ID.test(assignee) ? assignee : '',
    awaiting: params.get('awaiting') === '1',
    spam: (SPAMS as readonly string[]).includes(spam ?? '')
      ? (spam as LeadFilters['spam'])
      : DEFAULT_FILTERS.spam,
    q: (params.get('q') ?? '').slice(0, 100),
    sort: (SORTS as readonly string[]).includes(sort ?? '')
      ? (sort as LeadFilters['sort'])
      : DEFAULT_FILTERS.sort,
  };
}

export function applyFilters(base: URLSearchParams, f: LeadFilters): URLSearchParams {
  const next = new URLSearchParams(base);
  for (const key of ['status', 'source', 'assignee', 'awaiting', 'spam', 'q', 'sort']) {
    next.delete(key);
  }
  f.status.forEach((s) => next.append('status', s));
  f.source.forEach((s) => next.append('source', s));
  if (f.assignee) next.set('assignee', f.assignee);
  if (f.awaiting) next.set('awaiting', '1');
  if (f.spam !== DEFAULT_FILTERS.spam) next.set('spam', f.spam);
  if (f.q.trim()) next.set('q', f.q.trim());
  if (f.sort !== DEFAULT_FILTERS.sort) next.set('sort', f.sort);
  return next;
}

export function useInboxFilters() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const setFilters = useCallback(
    (patch: Partial<LeadFilters>) =>
      setParams((current) => applyFilters(current, { ...filtersFromParams(current), ...patch }), {
        replace: true, // filter tweaks should not fill the back button
      }),
    [setParams],
  );
  return { filters, setFilters };
}

export const activeFilterCount = (f: LeadFilters): number =>
  f.status.length +
  f.source.length +
  (f.assignee ? 1 : 0) +
  (f.awaiting ? 1 : 0) +
  (f.spam !== 'hide' ? 1 : 0) +
  (f.q.trim() ? 1 : 0);
