import { useMemo, useState } from 'react';
import { formatDateTime } from '../../lib/time';
import { formatPaise } from '../../lib/formatters';
import { LOST_REASON_LABEL, STATUS_LABEL } from './labels';
import type { LeadDetail } from './types';

const ACTIVITY_TEXT: Record<string, string> = {
  spam_flagged: 'Marked as spam',
  spam_cleared: 'Marked as not spam',
  assigned: 'Assigned',
  unassigned: 'Unassigned',
  follow_up_set: 'Follow-up set',
  follow_up_cleared: 'Follow-up cleared',
  note_deleted: 'A note was deleted',
};

const CAP = 15;

interface Event {
  key: string;
  at: string;
  text: string;
}

export function buildTimeline(lead: LeadDetail): Event[] {
  const who = (id: string | null) => (id ? (lead.people[id] ?? 'Someone') : 'The system');
  const events: Event[] = [];
  lead.statusHistory.forEach((h, i) => {
    let text = i === 0 ? 'Lead created' : `${who(h.by)} moved it to ${STATUS_LABEL[h.status]}`;
    if (h.lostReason) text += ` (${LOST_REASON_LABEL[h.lostReason]})`;
    if (h.wonValuePaise !== null) text += ` for ${formatPaise(h.wonValuePaise)}`;
    events.push({ key: `s${i}`, at: h.at, text });
  });
  lead.activity.forEach((a, i) => {
    events.push({
      key: `a${i}`,
      at: a.at,
      text: `${ACTIVITY_TEXT[a.type] ?? 'Activity'} by ${who(a.by)}`,
    });
  });
  // Newest first; a stable tiebreak keeps equal times in a fixed order.
  return events.sort(
    (x, y) => new Date(y.at).getTime() - new Date(x.at).getTime() || x.key.localeCompare(y.key),
  );
}

export function Timeline({ lead }: { lead: LeadDetail }) {
  const events = useMemo(() => buildTimeline(lead), [lead]);
  const [all, setAll] = useState(false);
  const shown = all ? events : events.slice(0, CAP);
  return (
    <section
      aria-labelledby="timeline-title"
      className="rounded-lg border border-gray-200 bg-white p-4"
    >
      <h2 id="timeline-title" className="text-lg font-semibold">
        Activity
      </h2>
      <ol className="mt-2 space-y-2">
        {shown.map((e) => (
          <li key={e.key} className="text-sm">
            <span className="font-medium">{e.text}</span>
            <span className="block text-gray-700">{formatDateTime(e.at)}</span>
          </li>
        ))}
      </ol>
      {events.length > CAP && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-3 min-h-[44px] text-sm font-medium text-orange-800 underline"
        >
          {all ? 'Show recent only' : `Show all ${events.length}`}
        </button>
      )}
    </section>
  );
}
