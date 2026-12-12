import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Modal } from '../components/Modal';
import { BUSINESS_PARAM, useSelectedBusiness } from '../features/app/useSelectedBusiness';
import { useBoardMove, type MoveRequest } from '../features/leads/boardMoves';
import { LostReasonDialog, WonValueDialog } from '../features/leads/dialogs';
import { flattenPages, useBoardColumn } from '../features/leads/hooks';
import { Tag } from '../features/leads/LeadBadges';
import { moveLabel, STATUS_LABEL } from '../features/leads/labels';
import { STATUSES, type LeadStatus, type LeadSummary } from '../features/leads/types';
import { getApiError } from '../lib/apiError';
import { formatAge } from '../lib/time';
import { useNow } from '../lib/useNow';

type Pending =
  | null
  | { kind: 'menu'; lead: LeadSummary }
  | { kind: 'lost'; lead: LeadSummary }
  | { kind: 'won'; lead: LeadSummary };

const btn =
  'min-h-[44px] rounded-md border border-gray-500 bg-white px-3 py-2 text-sm font-medium hover:bg-gray-100';

interface ColumnProps {
  businessId: string;
  status: LeadStatus;
  visibleOnMobile: boolean;
  carryBusiness: boolean;
  dragging: LeadSummary | null;
  onDragStart: (lead: LeadSummary) => void;
  onDragEnd: () => void;
  onDrop: (to: LeadStatus) => void;
  onMenu: (lead: LeadSummary) => void;
  now: number;
}

function Column(p: ColumnProps) {
  const query = useBoardColumn(p.businessId, p.status);
  const rows = flattenPages(query.data?.pages);
  const total = query.data?.pages[0]?.meta.total;
  // Only the columns this card may legally move to light up as drop targets.
  const canDrop = Boolean(p.dragging?.allowedTransitions.includes(p.status));
  const headingId = `col-${p.status}`;

  return (
    <section
      aria-labelledby={headingId}
      data-status={p.status}
      onDragOver={(e) => {
        if (canDrop) e.preventDefault();
      }}
      onDrop={(e) => {
        if (canDrop) {
          e.preventDefault();
          p.onDrop(p.status);
        }
      }}
      className={`${p.visibleOnMobile ? 'block' : 'hidden'} rounded-lg border bg-gray-100 p-2 md:block md:w-64 md:shrink-0 ${
        canDrop ? 'border-2 border-dashed border-orange-700' : 'border-gray-300'
      }`}
    >
      <h2 id={headingId} className="px-1 py-1 text-base font-semibold">
        {STATUS_LABEL[p.status]}{' '}
        <span className="font-normal text-gray-700">({total === undefined ? '…' : total})</span>
      </h2>
      {canDrop && <p className="px-1 text-xs font-medium text-orange-900">Drop here to move</p>}

      {query.isError && (
        <p role="alert" className="px-1 text-sm text-red-800">
          {getApiError(query.error).message}{' '}
          <button type="button" className="underline" onClick={() => void query.refetch()}>
            Try again
          </button>
        </p>
      )}
      {query.isSuccess && rows.length === 0 && (
        <p className="px-1 py-2 text-sm text-gray-700">No leads here.</p>
      )}

      <ul className="space-y-2">
        {rows.map((lead) => (
          <li
            key={lead.id}
            draggable={lead.allowedTransitions.length > 0}
            onDragStart={(e) => {
              e.dataTransfer?.setData('text/plain', lead.id);
              p.onDragStart(lead);
            }}
            onDragEnd={p.onDragEnd}
            className="rounded-md border border-gray-300 bg-white p-2"
          >
            <Link
              to={`/app/leads/${lead.id}${p.carryBusiness ? `?${BUSINESS_PARAM}=${lead.businessId}` : ''}`}
              className="block min-h-[44px] font-medium text-orange-900 underline"
            >
              {lead.contact.name}
            </Link>
            <p className="line-clamp-2 text-sm text-gray-800">{lead.messagePreview}</p>
            <p className="mt-1 text-xs text-gray-700">{formatAge(lead.createdAt, p.now)}</p>
            {lead.contact.isDemo && <Tag tone="amber">Demo number</Tag>}
            {lead.allowedTransitions.length > 0 && (
              <button
                type="button"
                className={`${btn} mt-2 w-full`}
                onClick={() => p.onMenu(lead)}
                aria-label={`Move ${lead.contact.name} to…`}
              >
                Move to…
              </button>
            )}
          </li>
        ))}
      </ul>

      {query.hasNextPage && (
        <button
          type="button"
          className={`${btn} mt-2 w-full`}
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? 'Loading…' : `Load more ${STATUS_LABEL[p.status]}`}
        </button>
      )}
    </section>
  );
}

export function BoardPage() {
  const { businessId, canSwitch } = useSelectedBusiness();
  const now = useNow();
  const [mobileStatus, setMobileStatus] = useState<LeadStatus>('new');
  const [dragging, setDragging] = useState<LeadSummary | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const { move, announcement, problem } = useBoardMove(businessId ?? 'none');
  const headingRef = useRef<HTMLHeadingElement>(null);

  // A moved card disappears from where its button was, which would drop keyboard focus onto the
  // page body. After a move, park focus on the page heading instead.
  useEffect(() => {
    if (announcement && document.activeElement === document.body) headingRef.current?.focus();
  }, [announcement]);

  if (!businessId) {
    return (
      <section>
        <h1 className="text-2xl font-semibold">Board</h1>
        <p className="mt-2 text-gray-700">Choose a business in the switcher to see its board.</p>
      </section>
    );
  }

  // The one place every route into a move goes through (menu, drag): lost and won ask first.
  const start = (lead: LeadSummary, to: LeadStatus) => {
    setDragging(null);
    if (to === 'lost') setPending({ kind: 'lost', lead });
    else if (to === 'won') setPending({ kind: 'won', lead });
    else {
      setPending(null);
      move({ lead, to } satisfies MoveRequest);
    }
  };

  return (
    <section>
      <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">
        Board
      </h1>
      <p className="mt-1 text-sm text-gray-700">
        Use “Move to…” on a card, or drag it to a highlighted column.
      </p>

      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      {problem && (
        <div role="alert" className="mt-3 rounded-md border border-red-600 bg-red-50 p-3 text-sm">
          {problem}
        </div>
      )}

      {/* Phones show one column at a time; wider screens show them all side by side. */}
      <div
        role="group"
        aria-label="Choose a column"
        className="mt-3 flex flex-wrap gap-2 md:hidden"
      >
        {STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={mobileStatus === s}
            onClick={() => setMobileStatus(s)}
            className={`${btn} ${mobileStatus === s ? 'border-orange-800 bg-orange-50 font-semibold' : ''}`}
          >
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>

      <div className="mt-3 space-y-3 md:flex md:gap-3 md:space-y-0 md:overflow-x-auto md:pb-2">
        {STATUSES.map((s) => (
          <Column
            key={s}
            businessId={businessId}
            status={s}
            visibleOnMobile={mobileStatus === s}
            carryBusiness={canSwitch}
            dragging={dragging}
            onDragStart={setDragging}
            onDragEnd={() => setDragging(null)}
            onDrop={(to) => dragging && start(dragging, to)}
            onMenu={(lead) => setPending({ kind: 'menu', lead })}
            now={now}
          />
        ))}
      </div>

      {pending?.kind === 'menu' && (
        <Modal title={`Move ${pending.lead.contact.name}`} onClose={() => setPending(null)}>
          <p className="text-sm text-gray-700">Now: {STATUS_LABEL[pending.lead.status]}</p>
          <ul className="mt-3 space-y-2">
            {pending.lead.allowedTransitions.map((to) => (
              <li key={to}>
                <button
                  type="button"
                  className={`${btn} w-full text-left`}
                  onClick={() => start(pending.lead, to)}
                >
                  {moveLabel(pending.lead.status, to)}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className={`${btn} mt-3 w-full`} onClick={() => setPending(null)}>
            Cancel
          </button>
        </Modal>
      )}
      {pending?.kind === 'lost' && (
        <LostReasonDialog
          onCancel={() => setPending(null)}
          onConfirm={(lostReason) => {
            move({ lead: pending.lead, to: 'lost', lostReason });
            setPending(null);
          }}
        />
      )}
      {pending?.kind === 'won' && (
        <WonValueDialog
          onCancel={() => setPending(null)}
          onConfirm={(wonValuePaise) => {
            move({
              lead: pending.lead,
              to: 'won',
              ...(wonValuePaise !== undefined && { wonValuePaise }),
            });
            setPending(null);
          }}
        />
      )}
    </section>
  );
}
