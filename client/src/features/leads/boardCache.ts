import type { InfiniteData } from '@tanstack/react-query';
import type { LeadListMeta, LeadStatus, LeadSummary } from './types';

export type BoardPage = { data: LeadSummary[]; meta: LeadListMeta };
export type BoardData = InfiniteData<BoardPage, number>;

/** Takes a lead out of a column (all loaded pages) and lowers its count. */
export function removeFromColumn(data: BoardData | undefined, id: string): BoardData | undefined {
  if (!data || !data.pages.some((p) => p.data.some((l) => l.id === id))) return data;
  return {
    ...data,
    pages: data.pages.map((p) => ({
      data: p.data.filter((l) => l.id !== id),
      meta: { ...p.meta, total: Math.max(0, p.meta.total - 1) },
    })),
  };
}

/**
 * Puts a moved lead at the top of its new column and raises the count. Its list of allowed moves
 * is unknown until the server answers (the table lives there), so it is empty meanwhile.
 */
export function addToColumn(
  data: BoardData | undefined,
  lead: LeadSummary,
  to: LeadStatus,
): BoardData | undefined {
  if (!data) return data;
  const moved: LeadSummary = {
    ...lead,
    status: to,
    version: lead.version + 1,
    allowedTransitions: [],
  };
  return {
    ...data,
    pages: data.pages.map((p, i) => ({
      data: i === 0 ? [moved, ...p.data.filter((l) => l.id !== lead.id)] : p.data,
      meta: { ...p.meta, total: p.meta.total + 1 },
    })),
  };
}
