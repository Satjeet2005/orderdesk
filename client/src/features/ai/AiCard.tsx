import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiError } from '../../lib/apiError';
import { useConfig } from '../config/useConfig';
import { rerunTriage } from '../leads/api';
import { leadKeys } from '../leads/hooks';
import { ScoreChip } from '../leads/LeadBadges';
import { URGENCY_LABEL } from '../leads/labels';
import type { LeadDetail } from '../leads/types';
import { aiCardState, extractedRows, TIMELINE_SOURCE_TEXT, UNAVAILABLE_TEXT } from './aiCardState';

const LANGUAGE_LABEL: Record<string, string> = {
  en: 'English',
  hi: 'Hindi',
  hinglish: 'Hinglish',
  pa: 'Punjabi',
  other: 'Another language',
};

const btn =
  'min-h-[44px] rounded-md border border-gray-500 bg-white px-4 py-2 font-medium hover:bg-gray-100 disabled:opacity-60';

interface Props {
  lead: LeadDetail;
  businessId: string;
  /** Owner or admin: the only people who may re-run the analysis. */
  canRerun: boolean;
}

// AI extracts, rules score, people decide. The card says so in its own words, and it is honest
// about every state a lead can be in, including "not analysed".
export function AiCard({ lead, businessId, canRerun }: Props) {
  const { demoMode } = useConfig();
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState('');
  const state = aiCardState(lead.ai);
  const rerun = useMutation({
    mutationFn: () => rerunTriage(lead.id),
    onSuccess: (fresh) => {
      setProblem('');
      queryClient.setQueryData(leadKeys.detail(businessId, lead.id), fresh);
    },
    onError: (err) => setProblem(getApiError(err).message),
  });

  return (
    <div
      className="rounded-lg border border-gray-200 bg-white p-4"
      role="group"
      aria-labelledby="ai-card-title"
    >
      <h2 id="ai-card-title" className="text-lg font-semibold">
        Lead score and analysis
      </h2>

      {state.kind === 'pending' && (
        <p role="status" aria-busy="true" className="mt-2 text-sm text-gray-800">
          Analysing…
        </p>
      )}

      {state.kind === 'unavailable' && (
        <div className="mt-2 space-y-2 text-sm">
          <p className="font-medium">Not analysed yet</p>
          <p className="text-gray-800">{UNAVAILABLE_TEXT[state.reason]}</p>
          {canRerun && (
            <button
              type="button"
              className={btn}
              disabled={rerun.isPending}
              onClick={() => rerun.mutate()}
            >
              {rerun.isPending ? 'Starting…' : 'Re-run analysis'}
            </button>
          )}
        </div>
      )}

      {state.kind === 'seed' && (
        <div className="mt-2 space-y-2 text-sm">
          <ScoreChip ai={lead.ai} />
          {lead.ai.summary && <p>{lead.ai.summary}</p>}
          <WhyScore reasons={lead.ai.reasons} />
          <p className="text-xs text-gray-700">Demo data. This score comes from simple rules.</p>
        </div>
      )}

      {state.kind === 'done' && (
        <div className="mt-2 space-y-3 text-sm">
          <p className="text-xs text-gray-700">
            The AI reads the enquiry and picks out the facts. Plain rules, not the AI, turn those
            facts into the score, and a person decides what to do.
          </p>
          <p>
            <span className="font-medium">Score: </span>
            {lead.ai.urgency && <strong>{URGENCY_LABEL[lead.ai.urgency]}</strong>}
            {lead.ai.score !== null && ` ${lead.ai.score} out of 100`}
          </p>
          {lead.ai.summary && (
            <p>
              <span className="font-medium">Summary: </span>
              {lead.ai.summary}
            </p>
          )}
          <WhyScore reasons={lead.ai.reasons} />
          <Facts lead={lead} />
          {lead.language && (
            <p>
              <span className="font-medium">Language: </span>
              {LANGUAGE_LABEL[lead.language] ?? lead.language}
            </p>
          )}
          {canRerun && (
            <button
              type="button"
              className={btn}
              disabled={rerun.isPending}
              onClick={() => rerun.mutate()}
            >
              {rerun.isPending ? 'Starting…' : 'Re-run analysis'}
            </button>
          )}
          {demoMode && (
            <p className="border-t border-gray-200 pt-2 text-xs text-gray-700">
              Analysed by Google Gemini (free tier). Don&rsquo;t enter real personal details.
            </p>
          )}
        </div>
      )}

      {problem && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {problem}
        </p>
      )}
    </div>
  );
}

function WhyScore({ reasons }: { reasons: string[] }) {
  if (reasons.length === 0) return null;
  return (
    <div>
      <p className="font-medium">Why this score (rules)</p>
      <ul className="list-disc pl-5">
        {reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
    </div>
  );
}

function Facts({ lead }: { lead: LeadDetail }) {
  const rows = extractedRows(lead.ai);
  if (rows.length === 0) return <p className="text-gray-700">No facts could be picked out.</p>;
  const source = lead.ai.timelineSource;
  return (
    <div>
      <p className="font-medium">What the AI found</p>
      <dl className="mt-1 space-y-2">
        {rows.map((row) => (
          <div key={row.key}>
            <dt className="inline font-medium">{row.label}: </dt>
            <dd className="inline">{row.value}</dd>
            {row.key === 'timeline' && source && (
              <span className="text-xs text-gray-700"> ({TIMELINE_SOURCE_TEXT[source]})</span>
            )}
            {row.quote && (
              <dd className="mt-0.5 text-xs text-gray-700">
                Their words: <q className="break-words">{row.quote}</q>
              </dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}
