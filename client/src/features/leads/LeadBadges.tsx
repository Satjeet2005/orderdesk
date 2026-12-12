import { scoreSourceLabel, STATUS_LABEL, URGENCY_LABEL } from './labels';
import type { LeadAiSummary, LeadStatus } from './types';

// Status is always TEXT (plus a shape/colour), never colour alone.
const STATUS_STYLE: Record<LeadStatus, string> = {
  new: 'border-blue-700 bg-blue-50 text-blue-900',
  contacted: 'border-sky-700 bg-sky-50 text-sky-900',
  qualified: 'border-indigo-700 bg-indigo-50 text-indigo-900',
  visit: 'border-violet-700 bg-violet-50 text-violet-900',
  negotiation: 'border-amber-700 bg-amber-50 text-amber-900',
  won: 'border-green-700 bg-green-50 text-green-900',
  lost: 'border-gray-600 bg-gray-100 text-gray-800',
};

export function StatusBadge({ status }: { status: LeadStatus }) {
  return (
    <span
      className={`inline-block rounded border px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[status]}`}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}

export function Tag({ children, tone = 'gray' }: { children: string; tone?: 'gray' | 'amber' }) {
  const style =
    tone === 'amber'
      ? 'border-amber-700 bg-amber-50 text-amber-950'
      : 'border-gray-500 bg-white text-gray-800';
  return (
    <span className={`inline-block rounded border px-2 py-0.5 text-xs font-medium ${style}`}>
      {children}
    </span>
  );
}

// "Hot" plus where the score came from. Seed data says "Auto-scored (rules)", never "AI".
export function ScoreChip({ ai }: { ai: Pick<LeadAiSummary, 'urgency' | 'score' | 'model'> }) {
  const origin = scoreSourceLabel(ai);
  if (!origin || ai.urgency === null) return null;
  return (
    <span className="text-xs text-gray-700">
      <strong>{URGENCY_LABEL[ai.urgency]}</strong>
      {ai.score !== null && ` ${ai.score}`} · {origin}
    </span>
  );
}
