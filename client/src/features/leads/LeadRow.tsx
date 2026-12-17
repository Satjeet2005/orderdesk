import { Link, useLocation } from 'react-router-dom';
import { formatAge, formatDuration } from '../../lib/time';
import { BUSINESS_PARAM } from '../app/useSelectedBusiness';
import { useLiveMark } from '../realtime/useRealtime';
import { ScoreChip, StatusBadge, Tag } from './LeadBadges';
import { sourceText } from './labels';
import { factsLine } from './leadFacts';
import type { LeadSummary } from './types';

interface LeadRowProps {
  lead: LeadSummary;
  assigneeName: string | null;
  /** Admins carry the business in the URL (?b=). */
  carryBusiness: boolean;
  now: number;
}

export function responseState(lead: LeadSummary, now: number): string {
  if (lead.firstResponseAt) {
    return `Replied in ${formatDuration(
      new Date(lead.firstResponseAt).getTime() - new Date(lead.createdAt).getTime(),
    )}`;
  }
  if (lead.status === 'new')
    return `Awaiting reply for ${formatDuration(now - new Date(lead.createdAt).getTime())}`;
  return 'No reply logged';
}

export function LeadRow({ lead, assigneeName, carryBusiness, now }: LeadRowProps) {
  const location = useLocation();
  const to = `/app/leads/${lead.id}${carryBusiness ? `?${BUSINESS_PARAM}=${lead.businessId}` : ''}`;
  const awaiting = !lead.firstResponseAt && lead.status === 'new';
  const live = useLiveMark(lead.id);
  const facts = factsLine(lead.ai.facts);
  return (
    <li
      className={`rounded-lg border border-gray-200 bg-white ${live ? 'live-flash' : ''}`}
      data-live={live?.kind}
    >
      <Link
        to={to}
        state={{ from: `${location.pathname}${location.search}` }}
        className="block min-h-[44px] p-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-gray-900">{lead.contact.name}</span>
          <StatusBadge status={lead.status} />
          {lead.contact.isDemo && <Tag tone="amber">Demo number</Tag>}
          {lead.isSpam && <Tag>Spam</Tag>}
          {lead.duplicateOf && <Tag>Possible duplicate</Tag>}
          {/* A fixed-width slot: the word appears without moving anything. */}
          <span
            data-live-word
            className="ml-auto inline-block min-w-[5rem] text-right text-xs font-semibold text-blue-900"
          >
            {live ? (live.kind === 'new' ? 'New' : 'Updated') : '\u00a0'}
          </span>
        </div>
        <p className="mt-1 line-clamp-1 text-sm text-gray-700">
          {lead.messagePreview || 'No message'}
        </p>
        {facts && (
          // Wraps rather than truncates, so an amount is never cut mid-number.
          <p className="mt-1 break-words text-sm font-medium text-gray-900" data-facts>
            <span aria-hidden="true">{facts.short}</span>
            <span className="sr-only">{facts.spoken}</span>
          </p>
        )}
        <p className="mt-1 text-xs text-gray-700">
          {sourceText(lead)} · {formatAge(lead.createdAt, now)} ·{' '}
          <span className={awaiting ? 'font-semibold text-red-800' : ''}>
            {responseState(lead, now)}
          </span>{' '}
          · {assigneeName ?? 'Unassigned'}
        </p>
        <div className="mt-1">
          <ScoreChip ai={lead.ai} />
        </div>
      </Link>
    </li>
  );
}
