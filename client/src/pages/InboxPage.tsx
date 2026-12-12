import { useEffect, useId, useMemo, useState } from 'react';
import { PageLoading } from '../components/PageLoading';
import { useSelectedBusiness } from '../features/app/useSelectedBusiness';
import { LeadRow } from '../features/leads/LeadRow';
import { flattenPages, useLeadList, useTeam } from '../features/leads/hooks';
import { activeFilterCount, useInboxFilters } from '../features/leads/inboxFilters';
import { SOURCE_LABEL, STATUS_LABEL } from '../features/leads/labels';
import { SOURCES, STATUSES, type LeadSource, type LeadStatus } from '../features/leads/types';
import { getApiError } from '../lib/apiError';
import { useNow } from '../lib/useNow';

const control = 'min-h-[44px] rounded-md border border-gray-400 bg-white px-3 py-2 text-base';

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export function InboxPage() {
  const { businessId, canSwitch } = useSelectedBusiness();
  const { filters, setFilters } = useInboxFilters();
  const query = useLeadList(businessId, filters);
  const team = useTeam(businessId);
  const ids = { q: useId(), assignee: useId(), sort: useId(), spam: useId() };

  // The search box types freely and commits to the URL shortly after the last key.
  const [text, setText] = useState(filters.q);
  const [seenQ, setSeenQ] = useState(filters.q);
  if (filters.q !== seenQ) {
    // The URL changed (back button, a link): show its search term.
    setSeenQ(filters.q);
    setText(filters.q);
  }
  useEffect(() => {
    if (text === filters.q) return;
    const timer = setTimeout(() => setFilters({ q: text }), 300);
    return () => clearTimeout(timer);
  }, [text, filters.q, setFilters]);

  const rows = useMemo(() => flattenPages(query.data?.pages), [query.data]);
  const total = query.data?.pages[0]?.meta.total;
  const names = useMemo(() => new Map((team.data ?? []).map((m) => [m.id, m.name])), [team.data]);
  const now = useNow();

  if (!businessId) {
    return (
      <section>
        <h1 className="text-2xl font-semibold">Inbox</h1>
        <p className="mt-2 text-gray-700">Choose a business in the switcher to see its leads.</p>
      </section>
    );
  }

  const searchTooShort = text.trim().length === 1;
  const filtered = activeFilterCount(filters) > 0;

  return (
    <section>
      <h1 className="text-2xl font-semibold">Inbox</h1>

      <form
        role="search"
        aria-label="Filter leads"
        onSubmit={(e) => {
          e.preventDefault();
          setFilters({ q: text });
        }}
        className="mt-4 space-y-3"
      >
        <div>
          <label htmlFor={ids.q} className="block text-sm font-medium">
            Search name, phone, email or message
          </label>
          <input
            id={ids.q}
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className={`${control} mt-1 w-full`}
            autoComplete="off"
            aria-describedby={searchTooShort ? `${ids.q}-hint` : undefined}
          />
          {searchTooShort && (
            <p id={`${ids.q}-hint`} className="mt-1 text-sm text-gray-700">
              Type at least 2 characters to search.
            </p>
          )}
        </div>

        <fieldset>
          <legend className="text-sm font-medium">Status</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {STATUSES.map((s: LeadStatus) => (
              <label
                key={s}
                className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-gray-400 bg-white px-3 text-sm"
              >
                <input
                  type="checkbox"
                  checked={filters.status.includes(s)}
                  onChange={() => setFilters({ status: toggle(filters.status, s) })}
                  className="h-5 w-5"
                />
                {STATUS_LABEL[s]}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-medium">Source</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {SOURCES.filter((s) => s !== 'voice_note').map((s: LeadSource) => (
              <label
                key={s}
                className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-gray-400 bg-white px-3 text-sm"
              >
                <input
                  type="checkbox"
                  checked={filters.source.includes(s)}
                  onChange={() => setFilters({ source: toggle(filters.source, s) })}
                  className="h-5 w-5"
                />
                {SOURCE_LABEL[s]}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor={ids.assignee} className="block text-sm font-medium">
              Assigned to
            </label>
            <select
              id={ids.assignee}
              value={filters.assignee}
              onChange={(e) => setFilters({ assignee: e.target.value })}
              className={`${control} mt-1 w-full`}
            >
              <option value="">Anyone</option>
              <option value="unassigned">Unassigned</option>
              {(team.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.sort} className="block text-sm font-medium">
              Sort by
            </label>
            <select
              id={ids.sort}
              value={filters.sort}
              onChange={(e) => setFilters({ sort: e.target.value as typeof filters.sort })}
              className={`${control} mt-1 w-full`}
            >
              <option value="newest">Newest first</option>
              <option value="oldest_awaiting">Longest waiting first</option>
              <option value="hot">Hottest first</option>
            </select>
          </div>
          <div>
            <label htmlFor={ids.spam} className="block text-sm font-medium">
              Spam
            </label>
            <select
              id={ids.spam}
              value={filters.spam}
              onChange={(e) => setFilters({ spam: e.target.value as typeof filters.spam })}
              className={`${control} mt-1 w-full`}
            >
              <option value="hide">Hidden</option>
              <option value="include">Show with other leads</option>
              <option value="only">Only spam</option>
            </select>
          </div>
        </div>

        <label className="flex min-h-[44px] w-fit cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={filters.awaiting}
            onChange={(e) => setFilters({ awaiting: e.target.checked })}
            className="h-5 w-5"
          />
          Awaiting first reply only
        </label>
      </form>

      <p role="status" aria-live="polite" className="mt-4 text-sm text-gray-800">
        {query.isPending
          ? 'Loading leads…'
          : total === undefined
            ? ''
            : `Showing ${rows.length} of ${total} ${total === 1 ? 'lead' : 'leads'}${filtered ? ' (filtered)' : ''}`}
      </p>

      {query.isError && (
        <div role="alert" className="mt-3 rounded-md border border-red-600 bg-red-50 p-3 text-sm">
          {getApiError(query.error).message}{' '}
          <button type="button" className="underline" onClick={() => void query.refetch()}>
            Try again
          </button>
        </div>
      )}

      {query.isPending && businessId && <PageLoading />}

      {query.isSuccess && rows.length === 0 && (
        <p className="mt-4 text-gray-700">
          {filtered ? 'No leads match these filters.' : 'No leads yet.'}
        </p>
      )}

      {rows.length > 0 && (
        <ul className="mt-3 space-y-2" aria-label="Leads">
          {rows.map((lead) => (
            <LeadRow
              key={lead.id}
              lead={lead}
              assigneeName={lead.assignedTo ? (names.get(lead.assignedTo) ?? 'Teammate') : null}
              carryBusiness={canSwitch}
              now={now}
            />
          ))}
        </ul>
      )}

      {query.hasNextPage && (
        <button
          type="button"
          onClick={() => void query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
          className="mt-4 min-h-[44px] w-full rounded-md border border-gray-500 bg-white px-4 py-2 font-medium hover:bg-gray-100 disabled:opacity-60"
        >
          {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </section>
  );
}
