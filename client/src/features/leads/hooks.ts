import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { getLead, listLeads, listTeam, PAGE_SIZE, type LeadFilters } from './api';
import type { LeadSummary } from './types';

// EVERY lead-related cache key starts ['leads', businessId, ...]. Two businesses can never share an
// entry, and one removeQueries(['leads']) forgets everything (business switch, logout).
export const leadKeys = {
  root: ['leads'] as const,
  list: (businessId: string, filters: LeadFilters) =>
    ['leads', businessId, 'list', filters] as const,
  detail: (businessId: string, id: string) => ['leads', businessId, 'detail', id] as const,
  team: (businessId: string) => ['leads', businessId, 'team'] as const,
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
      previous.current = businessId;
    }
  }, [businessId, queryClient]);
}
