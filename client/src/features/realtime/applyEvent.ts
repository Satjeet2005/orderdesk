import type { QueryClient } from '@tanstack/react-query';
import type { LeadEventName } from './controller';

export interface LeadEventPayload {
  leadId: string;
  businessId: string;
}

const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;

/** Only ids matter; anything else in a payload is ignored, and a malformed payload is dropped. */
export function readPayload(payload: unknown): LeadEventPayload | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const { leadId, businessId } = payload as Record<string, unknown>;
  return isId(leadId) && isId(businessId) ? { leadId, businessId } : null;
}

export interface Applied {
  kind: 'new' | 'updated';
  leadId: string;
}

/**
 * What an event means for the screen. An event for any business but the one on screen (an admin's
 * socket hears every business of the agency) changes nothing. Payloads carry no personal data, so
 * the details are read again through the normal API.
 */
export function classifyEvent(
  businessId: string,
  name: LeadEventName,
  payload: unknown,
): Applied | null {
  const p = readPayload(payload);
  if (!p || p.businessId !== businessId) return null;
  return { kind: name === 'lead:created' ? 'new' : 'updated', leadId: p.leadId };
}

/** Refetches this business's lists, board columns and Today, and the open lead if it is cached. */
export function refetchFor(
  queryClient: QueryClient,
  businessId: string,
  leadIds: Iterable<string>,
) {
  void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'list'] });
  void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'board'] });
  void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'today'] });
  for (const id of leadIds) {
    void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'detail', id] });
  }
}

/** After a reconnect nothing is known about what was missed: everything of this business is read again. */
export function refetchAll(queryClient: QueryClient, businessId: string) {
  void queryClient.invalidateQueries({ queryKey: ['leads', businessId] });
}
