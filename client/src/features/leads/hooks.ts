import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import {
  createLead,
  DEFAULT_FILTERS,
  getLead,
  getToday,
  listLeads,
  listTeam,
  PAGE_SIZE,
  type LeadFilters,
  type NewLeadInput,
} from './api';
import type { LeadStatus, LeadSummary } from './types';

// EVERY lead-related cache key starts ['leads', businessId, ...]. Two businesses can never share an
// entry, and one removeQueries(['leads']) forgets everything (business switch, logout).
export const leadKeys = {
  root: ['leads'] as const,
  list: (businessId: string, filters: LeadFilters) =>
    ['leads', businessId, 'list', filters] as const,
  detail: (businessId: string, id: string) => ['leads', businessId, 'detail', id] as const,
  team: (businessId: string) => ['leads', businessId, 'team'] as const,
  today: (businessId: string) => ['leads', businessId, 'today'] as const,
  boardRoot: (businessId: string) => ['leads', businessId, 'board'] as const,
  board: (businessId: string, status: LeadStatus) =>
    ['leads', businessId, 'board', status] as const,
};

export function useLeadList(businessId: string | null, filters: LeadFilters) {
  return useInfiniteQuery({
    queryKey: leadKeys.list(businessId ?? 'none', filters),
    enabled: Boolean(businessId),
    initialPageParam: 1,
    queryFn: ({ pageParam }) => listLeads(businessId!, filters, pageParam),
    getNextPageParam: (last) =>
      last.meta.page * PAGE_SIZE < last.meta.total ? last.meta.page + 1 : undefined,
    // Filters change often, so keep the old rows on screen meanwhile. ONLY within one business:
    // keepPreviousData would show the previous business's leads for a moment after a switch.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === businessId ? previous : undefined,
  });
}

/** All loaded pages as one list. Offset paging can repeat a row when new leads arrive meanwhile. */
export function flattenPages(pages: { data: LeadSummary[] }[] | undefined): LeadSummary[] {
  const seen = new Set<string>();
  const rows: LeadSummary[] = [];
  for (const page of pages ?? []) {
    for (const lead of page.data) {
      if (!seen.has(lead.id)) {
        seen.add(lead.id);
        rows.push(lead);
      }
    }
  }
  return rows;
}

export function useTeam(businessId: string | null) {
  return useQuery({
    queryKey: leadKeys.team(businessId ?? 'none'),
    enabled: Boolean(businessId),
    queryFn: () => listTeam(businessId!),
    staleTime: 5 * 60_000,
  });
}

export function useLeadDetail(businessId: string | null, id: string) {
  return useQuery({
    queryKey: leadKeys.detail(businessId ?? 'none', id),
    enabled: Boolean(businessId),
    queryFn: () => getLead(id),
    // While the analysis is running, look again every few seconds (the live update, when it
    // connects, makes this instant; this is the fallback).
    refetchInterval: (query) => (query.state.data?.ai.status === 'pending' ? 4000 : false),
  });
}

/**
 * Forgets every cached lead the moment the selected business changes (switcher, back button or a
 * pasted link). Rendered once inside the app shell.
 */
export function useClearLeadsOnBusinessChange(businessId: string | null) {
  const queryClient = useQueryClient();
  const previous = useRef(businessId);
  useEffect(() => {
    if (previous.current !== businessId) {
      queryClient.removeQueries({ queryKey: leadKeys.root });
      queryClient.removeQueries({ queryKey: ['settings'] });
      previous.current = businessId;
    }
  }, [businessId, queryClient]);
}

export const BOARD_PAGE_SIZE = 10;

/** One board column: its own paged query, so no column is ever unbounded. */
export function useBoardColumn(businessId: string | null, status: LeadStatus) {
  return useInfiniteQuery({
    queryKey: leadKeys.board(businessId ?? 'none', status),
    enabled: Boolean(businessId),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      listLeads(
        businessId!,
        { ...DEFAULT_FILTERS, status: [status], sort: 'newest' },
        pageParam,
        BOARD_PAGE_SIZE,
      ),
    getNextPageParam: (last) =>
      last.meta.page * BOARD_PAGE_SIZE < last.meta.total ? last.meta.page + 1 : undefined,
  });
}

/** The Today queue. Refreshed every minute and when the tab regains focus. */
export function useToday(businessId: string | null) {
  return useQuery({
    queryKey: leadKeys.today(businessId ?? 'none'),
    enabled: Boolean(businessId),
    queryFn: () => getToday(businessId!),
    staleTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

/** Adds a lead by hand, then refreshes THIS business's lists, board and Today (never another's). */
export function useCreateLead(businessId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, key }: { input: NewLeadInput; key: string }) =>
      createLead(businessId, input, key),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['leads', businessId] }),
  });
}
