import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageLoading } from '../components/PageLoading';
import { BUSINESS_PARAM, useSelectedBusiness } from '../features/app/useSelectedBusiness';
import * as api from '../features/leads/api';
import { ContactActions } from '../features/leads/ContactActions';
import { useToday } from '../features/leads/hooks';
import { StatusBadge, Tag } from '../features/leads/LeadBadges';
import { isPastTarget, tomorrowAt10 } from '../features/leads/todayRules';
import type { LeadSummary } from '../features/leads/types';
import { getApiError } from '../lib/apiError';
import { formatDateTime, formatDuration } from '../lib/time';
import { useNow } from '../lib/useNow';

const btn =
  'min-h-[44px] rounded-md border border-gray-500 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-100 disabled:opacity-60';
const primary =
  'min-h-[44px] rounded-md bg-orange-700 px-4 py-2 text-sm font-medium text-white hover:bg-orange-800 disabled:opacity-60';

export function TodayPage() {
  const { businessId, canSwitch } = useSelectedBusiness();
  const today = useToday(businessId);
  const queryClient = useQueryClient();
  const now = useNow();
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'today'] });
    void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'list'] });
  };
  const onError = (err: unknown) => {
    const e = getApiError(err);
    setNotice('');
    setProblem(
      e.status === 409
        ? 'This lead was updated by someone else. The list has been refreshed.'
        : e.message,
    );
    refresh();
  };

  const contact = useMutation({
    mutationFn: (lead: LeadSummary) =>
      api.transitionLead(lead.id, { to: 'contacted', expectedVersion: lead.version }),
    onSuccess: (lead) => {
      setProblem('');
      setNotice(`${lead.contact.name} marked as contacted.`);
      refresh();
    },
    onError,
  });
  const followUp = useMutation({
    mutationFn: ({ lead, next }: { lead: LeadSummary; next: Date | null; done: boolean }) =>
      api.updateLead(lead.id, { nextFollowUpAt: next ? next.toISOString() : null }),
    onSuccess: (lead, vars) => {
      setProblem('');
      setNotice(
        vars.done
          ? `Follow-up for ${lead.contact.name} marked done.`
          : `Follow-up for ${lead.contact.name} moved to tomorrow at 10:00.`,
      );
      refresh();
    },
    onError,
  });

  if (!businessId) {
    return (
      <section>
        <h1 className="text-2xl font-semibold">Today</h1>
        <p className="mt-2 text-gray-700">Choose a business in the switcher to see its queue.</p>
      </section>
    );
  }

  const linkTo = (lead: LeadSummary) =>
    `/app/leads/${lead.id}${canSwitch ? `?${BUSINESS_PARAM}=${lead.businessId}` : ''}`;
  const data = today.data;
  const awaiting = data?.awaitingReply.data ?? [];
  const overdue = awaiting.filter((l) => isPastTarget(l.awaitingForMs));
  const waiting = awaiting.filter((l) => !isPastTarget(l.awaitingForMs));
  const due = data?.followUpsDue.data ?? [];

  const awaitingCard = (lead: LeadSummary & { awaitingForMs: number }) => (
    <li key={lead.id} className="rounded-lg border border-gray-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to={linkTo(lead)}
          className="min-h-[44px] py-2 font-semibold text-orange-900 underline"
        >
          {lead.contact.name}
        </Link>
        <StatusBadge status={lead.status} />
        {lead.contact.isDemo && <Tag tone="amber">Demo number</Tag>}
      </div>
      <p className="line-clamp-2 text-sm text-gray-800">{lead.messagePreview}</p>
      <p className="mt-1 text-sm font-medium text-red-800">
        Waiting {formatDuration(now - new Date(lead.createdAt).getTime())} for a first reply
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {lead.allowedTransitions.includes('contacted') && (
          <button
            type="button"
            className={primary}
            disabled={contact.isPending}
            onClick={() => contact.mutate(lead)}
          >
            Mark contacted
          </button>
        )}
        <ContactActions contact={lead.contact} />
      </div>
    </li>
  );

  return (
    <section>
      <h1 className="text-2xl font-semibold">Today</h1>
      <div role="status" aria-live="polite" className="sr-only">
        {notice}
      </div>
      {notice && <p className="mt-2 text-sm text-green-900">{notice}</p>}
      {problem && (
        <div role="alert" className="mt-3 rounded-md border border-red-600 bg-red-50 p-3 text-sm">
          {problem}
        </div>
      )}
      {today.isPending && <PageLoading />}
      {today.isError && (
        <div role="alert" className="mt-3 rounded-md border border-red-600 bg-red-50 p-3 text-sm">
          {getApiError(today.error).message}{' '}
          <button type="button" className="underline" onClick={() => void today.refetch()}>
            Try again
          </button>
        </div>
      )}

      {data && (
        <>
          <section aria-labelledby="overdue-title" className="mt-5">
            <h2 id="overdue-title" className="text-lg font-semibold">
              Past the first-response target ({overdue.length})
            </h2>
            <p className="text-sm text-gray-700">
              Waiting more than an hour without a first reply.
            </p>
            {overdue.length === 0 ? (
              <p className="mt-2 text-sm text-gray-700">Nothing is overdue.</p>
            ) : (
              <ul className="mt-2 space-y-2">{overdue.map(awaitingCard)}</ul>
            )}
          </section>

          <section aria-labelledby="awaiting-title" className="mt-6">
            <h2 id="awaiting-title" className="text-lg font-semibold">
              Awaiting first reply ({waiting.length})
            </h2>
            <p className="text-sm text-gray-700">Oldest first.</p>
            {waiting.length === 0 ? (
              <p className="mt-2 text-sm text-gray-700">No new leads are waiting.</p>
            ) : (
              <ul className="mt-2 space-y-2">{waiting.map(awaitingCard)}</ul>
            )}
            {data.awaitingReply.total > awaiting.length && (
              <p className="mt-2 text-sm text-gray-700">
                Showing the oldest {awaiting.length} of {data.awaitingReply.total}. Use the inbox
                filter “Awaiting first reply only” for the rest.
              </p>
            )}
          </section>

          <section aria-labelledby="due-title" className="mt-6">
            <h2 id="due-title" className="text-lg font-semibold">
              Follow-ups due ({data.followUpsDue.total})
            </h2>
            {due.length === 0 ? (
              <p className="mt-2 text-sm text-gray-700">No follow-ups are due.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {due.map((lead) => (
                  <li key={lead.id} className="rounded-lg border border-gray-200 bg-white p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={linkTo(lead)}
                        className="min-h-[44px] py-2 font-semibold text-orange-900 underline"
                      >
                        {lead.contact.name}
                      </Link>
                      <StatusBadge status={lead.status} />
                      {lead.contact.isDemo && <Tag tone="amber">Demo number</Tag>}
                    </div>
                    <p className="text-sm font-medium text-red-800">
                      Due {lead.nextFollowUpAt ? formatDateTime(lead.nextFollowUpAt) : ''}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={primary}
                        disabled={followUp.isPending}
                        onClick={() => followUp.mutate({ lead, next: null, done: true })}
                      >
                        Done
                      </button>
                      <button
                        type="button"
                        className={btn}
                        disabled={followUp.isPending}
                        onClick={() =>
                          followUp.mutate({ lead, next: tomorrowAt10(new Date(now)), done: false })
                        }
                      >
                        Snooze to tomorrow 10:00
                      </button>
                      <ContactActions contact={lead.contact} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}
