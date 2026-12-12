import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useId, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { PageLoading } from '../components/PageLoading';
import { useSelectedBusiness, BUSINESS_PARAM } from '../features/app/useSelectedBusiness';
import { useAuth } from '../features/auth/useAuth';
import * as api from '../features/leads/api';
import { ContactActions } from '../features/leads/ContactActions';
import { ConfirmDialog, LostReasonDialog, WonValueDialog } from '../features/leads/dialogs';
import { leadKeys, useLeadDetail, useTeam } from '../features/leads/hooks';
import { ScoreChip, StatusBadge, Tag } from '../features/leads/LeadBadges';
import { moveLabel, SOURCE_LABEL, STATUS_LABEL } from '../features/leads/labels';
import { canDeleteLeads } from '../features/leads/permissions';
import { Timeline } from '../features/leads/Timeline';
import type { LeadDetail, LeadStatus, LostReason } from '../features/leads/types';
import { getApiError } from '../lib/apiError';
import { formatPaise } from '../lib/formatters';
import { formatDateTime } from '../lib/time';

const card = 'rounded-lg border border-gray-200 bg-white p-4';
const btn =
  'min-h-[44px] rounded-md border border-gray-500 bg-white px-4 py-2 font-medium hover:bg-gray-100 disabled:opacity-60';
const control = 'min-h-[44px] rounded-md border border-gray-400 bg-white px-3 py-2 text-base';

type Dialog = null | { kind: 'lost' } | { kind: 'won' } | { kind: 'delete' };

export function LeadDetailPage() {
  const { id = '' } = useParams();
  const { businessId } = useSelectedBusiness();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const lead = useLeadDetail(businessId, id);
  const team = useTeam(businessId);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const ids = { assign: useId(), note: useId(), follow: useId() };
  const [noteType, setNoteType] = useState<'note' | 'call'>('note');
  const [noteText, setNoteText] = useState('');
  const [followUp, setFollowUp] = useState('');

  const backTo = (location.state as { from?: string } | null)?.from ?? '/app/inbox';
  const key = leadKeys.detail(businessId ?? 'none', id);

  const accept = useCallback(
    (fresh: LeadDetail, message: string) => {
      queryClient.setQueryData(key, fresh);
      void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'list'] });
      setProblem('');
      setNotice(message);
    },
    [queryClient, key, businessId],
  );

  const fail = useCallback(
    (err: unknown) => {
      const e = getApiError(err);
      setNotice('');
      if (e.code === 'CONFLICT' && e.status === 409) {
        // Someone else changed it first. The 409 carries the current lead: show that.
        if (e.details && typeof e.details === 'object' && 'id' in e.details) {
          queryClient.setQueryData(key, e.details);
        } else {
          void queryClient.invalidateQueries({ queryKey: key });
        }
        void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'list'] });
        setProblem(
          'This lead was updated by someone else. We have refreshed it, so please check and try again.',
        );
      } else {
        void queryClient.invalidateQueries({ queryKey: key });
        setProblem(e.message);
      }
    },
    [queryClient, key, businessId],
  );

  const move = useMutation({
    mutationFn: (input: api.TransitionInput) => api.transitionLead(id, input),
    onSuccess: (fresh) => {
      setDialog(null);
      accept(fresh, `Status changed to ${STATUS_LABEL[fresh.status]}.`);
    },
    onError: (err) => {
      setDialog(null);
      fail(err);
    },
  });
  const patch = useMutation({
    mutationFn: (p: api.LeadPatch) => api.updateLead(id, p),
    onSuccess: (fresh) => accept(fresh, 'Saved.'),
    onError: fail,
  });
  const addNote = useMutation({
    mutationFn: () => api.addNote(id, noteType, noteText.trim()),
    onSuccess: (fresh) => {
      setNoteText('');
      accept(fresh, noteType === 'call' ? 'Call logged.' : 'Note added.');
    },
    onError: fail,
  });
  const removeNote = useMutation({
    mutationFn: (noteId: string) => api.deleteNote(id, noteId),
    onSuccess: (fresh) => accept(fresh, 'Note deleted.'),
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => api.deleteLead(id),
    onSuccess: () => {
      setDialog(null);
      queryClient.removeQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: ['leads', businessId, 'list'] });
      navigate(
        '/app/inbox' + (user?.role === 'agency_admin' ? `?${BUSINESS_PARAM}=${businessId}` : ''),
        {
          replace: true,
        },
      );
    },
    onError: (err) => {
      setDialog(null);
      fail(err);
    },
  });

  if (!businessId) {
    return (
      <section>
        <h1 className="text-2xl font-semibold">Lead</h1>
        <p className="mt-2 text-gray-700">Choose a business in the switcher to open this lead.</p>
      </section>
    );
  }
  if (lead.isPending) return <PageLoading />;
  if (lead.isError || !lead.data) {
    return (
      <section>
        <h1 className="text-2xl font-semibold">Lead not found</h1>
        <p className="mt-2 text-gray-700">
          It may have been deleted, or it is not in this business.
        </p>
        <Link to={backTo} className="mt-4 inline-block min-h-[44px] text-orange-800 underline">
          Back to the inbox
        </Link>
      </section>
    );
  }

  const l = lead.data;
  const busy = move.isPending || patch.isPending;
  const startMove = (to: LeadStatus) => {
    if (to === 'lost') setDialog({ kind: 'lost' });
    else if (to === 'won') setDialog({ kind: 'won' });
    else move.mutate({ to, expectedVersion: l.version });
  };

  const submitNote = (e: FormEvent) => {
    e.preventDefault();
    if (noteText.trim()) addNote.mutate();
  };

  return (
    <section className="space-y-4">
      <Link to={backTo} className="inline-flex min-h-[44px] items-center text-orange-800 underline">
        ← Back to the inbox
      </Link>

      {/* Announced to screen readers whenever something changes. */}
      <div role="status" aria-live="polite" className="sr-only">
        {notice}
      </div>
      {problem && (
        <div
          role="alert"
          className="rounded-md border border-red-600 bg-red-50 p-3 text-sm text-red-900"
        >
          {problem}
        </div>
      )}

      <header className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">{l.contact.name}</h1>
          <StatusBadge status={l.status} />
          {l.contact.isDemo && <Tag tone="amber">Demo number</Tag>}
          {l.isSpam && <Tag>Spam</Tag>}
        </div>
        <p className="mt-1 text-sm text-gray-700">
          {SOURCE_LABEL[l.source]} · received {formatDateTime(l.createdAt)}
        </p>
        {l.duplicateOf && (
          <p className="mt-1 text-sm">
            <Link
              to={`/app/leads/${l.duplicateOf}${user?.role === 'agency_admin' ? `?${BUSINESS_PARAM}=${businessId}` : ''}`}
              className="text-orange-800 underline"
            >
              Possible duplicate: see the earlier lead from the same number
            </Link>
          </p>
        )}
      </header>

      <div className={card}>
        <h2 className="text-lg font-semibold">Contact</h2>
        <dl className="mt-2 space-y-1 text-sm">
          <div>
            <dt className="inline font-medium">Phone: </dt>
            <dd className="inline">{l.contact.phone ?? l.contact.phoneRaw ?? 'Not given'}</dd>
          </div>
          {l.contact.email && (
            <div>
              <dt className="inline font-medium">Email: </dt>
              <dd className="inline">{l.contact.email}</dd>
            </div>
          )}
        </dl>
        <div className="mt-3">
          <ContactActions contact={l.contact} />
        </div>
      </div>

      <div className={card}>
        <h2 className="text-lg font-semibold">Message</h2>
        <p className="mt-2 whitespace-pre-wrap break-words">{l.message || 'No message'}</p>
        {l.formAnswers && (l.formAnswers.budget || l.formAnswers.timeline) && (
          <dl className="mt-3 space-y-1 text-sm">
            {l.formAnswers.budget && (
              <div>
                <dt className="inline font-medium">Budget given: </dt>
                <dd className="inline">{l.formAnswers.budget}</dd>
              </div>
            )}
            {l.formAnswers.timeline && (
              <div>
                <dt className="inline font-medium">Timeline given: </dt>
                <dd className="inline">{l.formAnswers.timeline.replace(/_/g, ' ')}</dd>
              </div>
            )}
          </dl>
        )}
        {l.attribution && (
          <dl className="mt-3 space-y-1 text-sm text-gray-800">
            {l.attribution.pageUrl && (
              <div>
                <dt className="inline font-medium">Page: </dt>
                <dd className="inline break-all">{l.attribution.pageUrl}</dd>
              </div>
            )}
            {l.attribution.utmSource && (
              <div>
                <dt className="inline font-medium">Source: </dt>
                <dd className="inline">{l.attribution.utmSource}</dd>
              </div>
            )}
            {l.attribution.utmMedium && (
              <div>
                <dt className="inline font-medium">Medium: </dt>
                <dd className="inline">{l.attribution.utmMedium}</dd>
              </div>
            )}
            {l.attribution.utmCampaign && (
              <div>
                <dt className="inline font-medium">Campaign: </dt>
                <dd className="inline">{l.attribution.utmCampaign}</dd>
              </div>
            )}
          </dl>
        )}
      </div>

      <div className={card} aria-labelledby="analysis-title" role="group">
        <h2 id="analysis-title" className="text-lg font-semibold">
          Lead score
        </h2>
        {l.ai.score === null ? (
          <p className="mt-2 text-sm text-gray-700">Not scored yet.</p>
        ) : (
          <div className="mt-2 space-y-2 text-sm">
            <ScoreChip ai={l.ai} />
            {l.ai.summary && <p>{l.ai.summary}</p>}
            {l.ai.reasons.length > 0 && (
              <ul className="list-disc pl-5">
                {l.ai.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className={card}>
        <h2 className="text-lg font-semibold">Status</h2>
        <p className="mt-1 text-sm">
          Now: <strong>{STATUS_LABEL[l.status]}</strong>
          {l.wonValuePaise !== null && ` · value ${formatPaise(l.wonValuePaise)}`}
        </p>
        {l.allowedTransitions.length === 0 ? (
          <p className="mt-2 text-sm text-gray-700">No further moves are available to you.</p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {l.allowedTransitions.map((to) => (
              <button
                key={to}
                type="button"
                disabled={busy}
                onClick={() => startMove(to)}
                className={btn}
              >
                {moveLabel(l.status, to)}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={card}>
        <h2 className="text-lg font-semibold">Handling</h2>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor={ids.assign} className="block text-sm font-medium">
              Assigned to
            </label>
            <select
              id={ids.assign}
              className={`${control} mt-1`}
              value={l.assignedTo ?? ''}
              disabled={patch.isPending}
              onChange={(e) => patch.mutate({ assignedTo: e.target.value || null })}
            >
              <option value="">Unassigned</option>
              {(team.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className={btn}
            disabled={patch.isPending}
            onClick={() => patch.mutate({ isSpam: !l.isSpam })}
          >
            {l.isSpam ? 'Not spam' : 'Mark as spam'}
          </button>
        </div>
        <div className="mt-3">
          <label htmlFor={ids.follow} className="block text-sm font-medium">
            Next follow-up{l.nextFollowUpAt ? `: ${formatDateTime(l.nextFollowUpAt)}` : ''}
          </label>
          <div className="mt-1 flex flex-wrap gap-2">
            <input
              id={ids.follow}
              type="datetime-local"
              value={followUp}
              onChange={(e) => setFollowUp(e.target.value)}
              className={control}
            />
            <button
              type="button"
              className={btn}
              disabled={patch.isPending || !followUp}
              onClick={() => patch.mutate({ nextFollowUpAt: new Date(followUp).toISOString() })}
            >
              Set follow-up
            </button>
            {l.nextFollowUpAt && (
              <button
                type="button"
                className={btn}
                disabled={patch.isPending}
                onClick={() => patch.mutate({ nextFollowUpAt: null })}
              >
                Clear follow-up
              </button>
            )}
          </div>
        </div>
      </div>

      <div className={card}>
        <h2 className="text-lg font-semibold">Notes and calls</h2>
        <form onSubmit={submitNote} className="mt-2 space-y-2">
          <div className="flex gap-2">
            <label className="flex min-h-[44px] items-center gap-2 rounded-md border border-gray-400 px-3">
              <input
                type="radio"
                name="note-type"
                checked={noteType === 'note'}
                onChange={() => setNoteType('note')}
                className="h-5 w-5"
              />
              Note
            </label>
            <label className="flex min-h-[44px] items-center gap-2 rounded-md border border-gray-400 px-3">
              <input
                type="radio"
                name="note-type"
                checked={noteType === 'call'}
                onChange={() => setNoteType('call')}
                className="h-5 w-5"
              />
              Call log
            </label>
          </div>
          <label htmlFor={ids.note} className="block text-sm font-medium">
            {noteType === 'call' ? 'What was said on the call' : 'Write a note'}
          </label>
          <textarea
            id={ids.note}
            rows={3}
            maxLength={1000}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            className="w-full rounded-md border border-gray-400 px-3 py-2 text-base"
          />
          <button type="submit" className={btn} disabled={addNote.isPending || !noteText.trim()}>
            {noteType === 'call' ? 'Log call' : 'Add note'}
          </button>
        </form>
        <ul className="mt-3 space-y-2">
          {[...l.notes]
            .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
            .map((n) => (
              <li key={n.id} className="rounded-md border border-gray-200 p-3 text-sm">
                <p className="font-medium">
                  {n.type === 'call' ? 'Call' : 'Note'} by {l.people[n.by] ?? 'someone'} ·{' '}
                  <span className="font-normal text-gray-700">{formatDateTime(n.at)}</span>
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words">{n.text}</p>
                {n.canDelete && (
                  <button
                    type="button"
                    className="mt-1 min-h-[44px] text-sm font-medium text-red-800 underline"
                    onClick={() => removeNote.mutate(n.id)}
                    disabled={removeNote.isPending}
                  >
                    Delete note
                  </button>
                )}
              </li>
            ))}
        </ul>
      </div>

      <Timeline lead={l} />

      {user && canDeleteLeads(user.role) && (
        <div className={card}>
          <h2 className="text-lg font-semibold">Delete lead</h2>
          <p className="mt-1 text-sm text-gray-700">
            Removes the lead and everything on it, for example when the person asks for their data
            to be erased.
          </p>
          <button
            type="button"
            onClick={() => setDialog({ kind: 'delete' })}
            className="mt-2 min-h-[44px] rounded-md border border-red-700 px-4 py-2 font-medium text-red-800 hover:bg-red-50"
          >
            Delete this lead
          </button>
        </div>
      )}

      {dialog?.kind === 'lost' && (
        <LostReasonDialog
          pending={move.isPending}
          onCancel={() => setDialog(null)}
          onConfirm={(reason: LostReason) =>
            move.mutate({ to: 'lost', expectedVersion: l.version, lostReason: reason })
          }
        />
      )}
      {dialog?.kind === 'won' && (
        <WonValueDialog
          pending={move.isPending}
          onCancel={() => setDialog(null)}
          onConfirm={(paise) =>
            move.mutate({
              to: 'won',
              expectedVersion: l.version,
              ...(paise !== undefined && { wonValuePaise: paise }),
            })
          }
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title="Delete this lead?"
          body="This permanently removes the lead, its notes and its history. It cannot be undone."
          confirmLabel="Delete lead"
          pending={remove.isPending}
          onCancel={() => setDialog(null)}
          onConfirm={() => remove.mutate()}
        />
      )}
    </section>
  );
}
