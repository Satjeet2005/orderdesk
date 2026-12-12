import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiError } from '../../lib/apiError';
import { transitionLead } from './api';
import { addToColumn, removeFromColumn, type BoardData } from './boardCache';
import { leadKeys } from './hooks';
import { STATUS_LABEL } from './labels';
import type { LeadStatus, LeadSummary, LostReason } from './types';

export interface MoveRequest {
  lead: LeadSummary;
  to: LeadStatus;
  lostReason?: LostReason;
  wonValuePaise?: number;
}

/**
 * Optimistic board moves. The card jumps at once; if the server refuses (409 someone else changed
 * it, 403, anything) the snapshot is put back exactly and a message says why. Afterwards every
 * board column is refetched, so counts and each card's allowed moves are the server's truth.
 */
export function useBoardMove(businessId: string) {
  const queryClient = useQueryClient();
  const [announcement, setAnnouncement] = useState('');
  const [problem, setProblem] = useState('');

  const mutation = useMutation({
    mutationFn: ({ lead, to, lostReason, wonValuePaise }: MoveRequest) =>
      transitionLead(lead.id, {
        to,
        expectedVersion: lead.version,
        ...(lostReason && { lostReason }),
        ...(wonValuePaise !== undefined && { wonValuePaise }),
      }),
    onMutate: async ({ lead, to }) => {
      setProblem('');
      await queryClient.cancelQueries({ queryKey: leadKeys.boardRoot(businessId) });
      const snapshot = queryClient.getQueriesData<BoardData>({
        queryKey: leadKeys.boardRoot(businessId),
      });
      queryClient.setQueryData<BoardData>(leadKeys.board(businessId, lead.status), (d) =>
        removeFromColumn(d, lead.id),
      );
      queryClient.setQueryData<BoardData>(leadKeys.board(businessId, to), (d) =>
        addToColumn(d, lead, to),
      );
      return { snapshot };
    },
    onError: (err, { lead }, context) => {
      for (const [key, data] of (context?.snapshot ?? []) as [QueryKey, BoardData | undefined][]) {
        queryClient.setQueryData(key, data);
      }
      const e = getApiError(err);
      setAnnouncement('');
      setProblem(
        e.status === 409
          ? `${lead.contact.name} was updated by someone else, so the move was undone. The board has been refreshed.`
          : e.status === 403
            ? `You are not allowed to make that move, so it was undone.`
            : `The move did not work and was undone: ${e.message}`,
      );
    },
    onSuccess: (updated, { to }) => {
      setProblem('');
      setAnnouncement(`${updated.contact.name} moved to ${STATUS_LABEL[to]}.`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: leadKeys.boardRoot(businessId) });
      void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'list'] });
      void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'today'] });
    },
  });

  return { move: mutation.mutate, pending: mutation.isPending, announcement, problem };
}
