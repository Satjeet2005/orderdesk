import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { getApiError } from '../../lib/apiError';
import { formatDateTime } from '../../lib/time';
import * as api from './api';
import { DISABLED_LINK_TEXT, FLAG_TEXT, needsAmountCheck, splitAmounts } from './replyText';
import type { Reply, ReplyChannel } from './types';

const btn =
  'min-h-[44px] rounded-md border border-gray-500 bg-white px-4 py-2 font-medium hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-60';
const primary =
  'min-h-[44px] rounded-md bg-orange-700 px-4 py-2 font-medium text-white hover:bg-orange-800 disabled:cursor-not-allowed disabled:opacity-60';

export const replyKeys = {
  list: (businessId: string, leadId: string) => ['leads', businessId, 'replies', leadId] as const,
};

interface Props {
  leadId: string;
  businessId: string;
  /** A fictional number: no link is ever offered, whatever the server says. */
  contactIsDemo: boolean;
}

export function ReplyComposer({ leadId, businessId, contactIsDemo }: Props) {
  const queryClient = useQueryClient();
  const key = replyKeys.list(businessId, leadId);
  const replies = useQuery({ queryKey: key, queryFn: () => api.listReplies(leadId) });
  const ids = {
    channel: useId(),
    instruction: useId(),
    text: useId(),
    own: useId(),
    confirm: useId(),
  };

  const [channel, setChannel] = useState<ReplyChannel>('whatsapp');
  const [instruction, setInstruction] = useState('');
  const [ownText, setOwnText] = useState('');
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');

  const list = replies.data ?? [];
  const draft = list.find((r) => r.status === 'draft') ?? null;
  const history = list.filter((r) => r.id !== draft?.id);

  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const fail = (err: unknown) => {
    setNotice('');
    setProblem(getApiError(err).message);
  };
  const ok = (message: string) => {
    setProblem('');
    setNotice(message);
    void refresh();
  };

  const create = useMutation({
    mutationFn: (input: api.DraftInput) => api.createReply(leadId, input),
    onSuccess: (_r, input) => {
      if (input.text) setOwnText('');
      ok(
        input.text
          ? 'Your text is saved as a draft.'
          : 'Draft ready. Read it and change anything you like.',
      );
    },
    onError: fail,
  });

  return (
    <div
      className="rounded-lg border border-gray-200 bg-white p-4"
      role="group"
      aria-labelledby="reply-title"
    >
      <h2 id="reply-title" className="text-lg font-semibold">
        Reply
      </h2>
      <p className="mt-1 text-sm text-gray-700">
        The AI can draft a reply. You read it, you send it yourself, and you tell us when it is
        sent. Nothing is ever sent for you.
      </p>
      <div role="status" aria-live="polite" className="sr-only">
        {notice}
      </div>
      {problem && (
        <p
          role="alert"
          className="mt-2 rounded-md border border-red-600 bg-red-50 p-2 text-sm text-red-900"
        >
          {problem}
        </p>
      )}

      {replies.isError && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {getApiError(replies.error).message}
        </p>
      )}

      {draft ? (
        <DraftEditor
          // a new saved text starts over: the amounts need a fresh look
          key={`${draft.id}:${draft.text}`}
          reply={draft}
          onChanged={ok}
          onFail={fail}
          contactIsDemo={contactIsDemo}
          onNotice={(m) => {
            setProblem('');
            setNotice(m);
          }}
        />
      ) : (
        <div className="mt-3 space-y-3">
          <fieldset>
            <legend className="text-sm font-medium">Send it by</legend>
            <div className="mt-1 flex gap-2">
              {(['whatsapp', 'email'] as const).map((c) => (
                <label
                  key={c}
                  className="flex min-h-[44px] items-center gap-2 rounded-md border border-gray-400 px-3"
                >
                  <input
                    type="radio"
                    name={ids.channel}
                    checked={channel === c}
                    onChange={() => setChannel(c)}
                    className="h-5 w-5"
                  />
                  {c === 'whatsapp' ? 'WhatsApp' : 'Email'}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor={ids.instruction} className="block text-sm font-medium">
              Anything the draft should mention (optional)
            </label>
            <input
              id={ids.instruction}
              type="text"
              maxLength={200}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-md border border-gray-400 px-3 py-2 text-base"
            />
          </div>
          <button
            type="button"
            className={primary}
            disabled={create.isPending}
            onClick={() =>
              create.mutate({
                channel,
                ...(instruction.trim() && { instruction: instruction.trim() }),
              })
            }
          >
            {create.isPending ? 'Drafting…' : 'Draft a reply'}
          </button>

          <div className="border-t border-gray-200 pt-3">
            <label htmlFor={ids.own} className="block text-sm font-medium">
              Or write your own
            </label>
            <textarea
              id={ids.own}
              rows={3}
              maxLength={1000}
              value={ownText}
              onChange={(e) => setOwnText(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-400 px-3 py-2 text-base"
            />
            <button
              type="button"
              className={`${btn} mt-2`}
              disabled={create.isPending || !ownText.trim()}
              onClick={() => create.mutate({ channel, text: ownText.trim() })}
            >
              Save as a draft
            </button>
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className="mt-4 border-t border-gray-200 pt-3">
          <h3 className="text-sm font-semibold">Earlier replies</h3>
          <ul className="mt-2 space-y-2">
            {history.map((r) => (
              <li key={r.id} className="rounded-md border border-gray-200 p-3 text-sm">
                <p className="font-medium">
                  {r.channel === 'whatsapp' ? 'WhatsApp' : 'Email'} ·{' '}
                  {r.origin === 'ai' ? 'AI draft' : 'Written by hand'} · {statusText(r)}
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words text-gray-800">{r.text}</p>
                {r.status === 'sent' && (
                  <p className="mt-1 text-xs text-gray-700">
                    You told us this was sent. We cannot confirm that it was delivered.
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function statusText(r: Reply): string {
  if (r.status === 'sent')
    return `Marked as sent ${r.sentAt ? formatDateTime(r.sentAt) : ''}`.trim();
  if (r.status === 'discarded') return 'Discarded';
  if (r.openedAt) return `Link opened ${formatDateTime(r.openedAt)}, not marked as sent`;
  return 'Draft';
}

interface EditorProps {
  reply: Reply;
  contactIsDemo: boolean;
  onChanged: (message: string) => void;
  onFail: (err: unknown) => void;
  onNotice: (message: string) => void;
}

function DraftEditor({ reply, contactIsDemo, onChanged, onFail, onNotice }: EditorProps) {
  const ids = { text: useId(), confirm: useId(), reason: useId() };
  const saved = reply.text;
  const [text, setText] = useState(saved);
  const [confirmed, setConfirmed] = useState(false);
  const dirty = text.trim() !== saved.trim();
  const mustConfirm = needsAmountCheck(reply.guardrailFlags);
  const blocked = (mustConfirm && !confirmed) || dirty;

  const save = useMutation({
    mutationFn: () => api.editReply(reply.id, text.trim()),
    onSuccess: () => onChanged('Changes saved.'),
    onError: onFail,
  });
  const opened = useMutation({
    mutationFn: () => api.markOpened(reply.id),
    onSuccess: () =>
      onChanged(
        'Link opened. We cannot see whether you sent it, so press “Mark as sent” when you have.',
      ),
    onError: onFail,
  });
  const sent = useMutation({
    mutationFn: () => api.markSent(reply.id),
    onSuccess: () => onChanged('Marked as sent.'),
    onError: onFail,
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      onNotice(
        'Copied. We cannot confirm that it is delivered. Press “Mark as sent” after you send it.',
      );
    } catch {
      onFail(new Error('Could not copy automatically. Select the text and press Ctrl+C.'));
    }
  }

  const url = contactIsDemo ? null : reply.link.url;
  const disabledReason = contactIsDemo ? 'demo_number' : reply.link.disabledReason;
  const linkLabel = reply.channel === 'whatsapp' ? 'Open in WhatsApp' : 'Email';
  const pieces = splitAmounts(text);
  const hasAmount = pieces.some((p) => p.amount);

  return (
    <div className="mt-3 space-y-3">
      <div>
        <label htmlFor={ids.text} className="block text-sm font-medium">
          Your {reply.channel === 'whatsapp' ? 'WhatsApp message' : 'email'} (you can edit it)
        </label>
        <textarea
          id={ids.text}
          rows={6}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="mt-1 w-full rounded-md border border-gray-400 px-3 py-2 text-base"
        />
        <p className="mt-1 text-xs text-gray-700">
          {reply.origin === 'ai' ? 'Drafted by AI' : 'Written by hand'}
          {reply.language && ` · language: ${reply.language}`}
        </p>
      </div>

      {reply.guardrailFlags.length > 0 && (
        <ul className="list-disc space-y-1 rounded-md border border-amber-700 bg-amber-50 p-3 pl-7 text-sm text-amber-950">
          {reply.guardrailFlags.map((f) => (
            <li key={f}>{FLAG_TEXT[f]}</li>
          ))}
        </ul>
      )}

      {hasAmount && (
        <p className="text-sm" aria-label="Preview with amounts marked">
          <span className="font-medium">Amounts in this message: </span>
          {pieces.map((p, i) =>
            p.amount ? (
              <mark
                key={i}
                className="rounded bg-yellow-200 px-1 font-semibold text-gray-900 underline"
              >
                {p.text}
                <span className="sr-only"> (amount, check it)</span>
              </mark>
            ) : (
              <span key={i}>{p.text}</span>
            ),
          )}
        </p>
      )}

      {mustConfirm && (
        <label htmlFor={ids.confirm} className="flex min-h-[44px] items-start gap-3 text-sm">
          <input
            id={ids.confirm}
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-1 h-5 w-5"
          />
          <span>I checked the amounts in this message and they are correct.</span>
        </label>
      )}

      {dirty && (
        <p className="text-sm text-gray-800">
          Save your changes first, so the link and “Mark as sent” use the text you see.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={btn}
          disabled={!dirty || !text.trim() || save.isPending}
          onClick={() => save.mutate()}
        >
          Save changes
        </button>
        <button type="button" className={btn} onClick={() => void copy()}>
          Copy
        </button>
        {url && !blocked ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className={`${primary} inline-flex items-center`}
            onClick={() => opened.mutate()}
          >
            {linkLabel}
          </a>
        ) : (
          <button type="button" className={primary} disabled aria-describedby={ids.reason}>
            {linkLabel}
          </button>
        )}
        <button
          type="button"
          className={btn}
          disabled={blocked || sent.isPending}
          onClick={() => sent.mutate()}
        >
          Mark as sent
        </button>
      </div>

      <p id={ids.reason} className="text-xs text-gray-700">
        {!url && disabledReason
          ? DISABLED_LINK_TEXT[disabledReason]
          : mustConfirm && !confirmed
            ? 'Tick the box above to enable sending.'
            : 'Copy and the link only prepare the message. We cannot confirm delivery, so press “Mark as sent” once you have sent it.'}
      </p>
    </div>
  );
}
