import { useId, useState, type FormEvent } from 'react';
import { Modal } from '../../components/Modal';
import { parseRupeesToPaise } from '../../lib/formatters';
import { LOST_REASON_LABEL } from './labels';
import { LOST_REASONS, type LostReason } from './types';

const primary =
  'min-h-[44px] rounded-md bg-orange-700 px-4 py-2 font-medium text-white hover:bg-orange-800 disabled:opacity-60';
const secondary =
  'min-h-[44px] rounded-md border border-gray-500 bg-white px-4 py-2 font-medium hover:bg-gray-100';

interface BaseProps {
  onCancel: () => void;
  pending?: boolean;
}

export function LostReasonDialog({
  onCancel,
  onConfirm,
  pending,
}: BaseProps & { onConfirm: (reason: LostReason) => void }) {
  const [reason, setReason] = useState<LostReason | ''>('');
  const [error, setError] = useState('');
  const errorId = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!reason) {
      setError('Choose a reason.');
      return;
    }
    onConfirm(reason);
  }

  return (
    <Modal title="Why was this lead lost?" onClose={onCancel}>
      <form onSubmit={submit}>
        <fieldset aria-describedby={error ? errorId : undefined}>
          <legend className="sr-only">Reason</legend>
          <div className="space-y-2">
            {LOST_REASONS.filter((r) => r !== 'spam').map((r) => (
              <label
                key={r}
                className="flex min-h-[44px] items-center gap-3 rounded-md border border-gray-300 px-3"
              >
                <input
                  type="radio"
                  name="lost-reason"
                  value={r}
                  checked={reason === r}
                  onChange={() => {
                    setReason(r);
                    setError('');
                  }}
                  className="h-5 w-5"
                />
                {LOST_REASON_LABEL[r]}
              </label>
            ))}
          </div>
        </fieldset>
        {error && (
          <p id={errorId} role="alert" className="mt-2 text-sm font-medium text-red-700">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondary}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primary}>
            Mark as lost
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function WonValueDialog({
  onCancel,
  onConfirm,
  pending,
}: BaseProps & { onConfirm: (paise: number | undefined) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const inputId = useId();
  const errorId = `${inputId}-error`;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (text.trim() === '') return onConfirm(undefined); // the value is optional
    const parsed = parseRupeesToPaise(text);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    onConfirm(parsed.paise);
  }

  return (
    <Modal title="Mark as won" onClose={onCancel}>
      <form onSubmit={submit} noValidate>
        <label htmlFor={inputId} className="block text-sm font-medium">
          Deal value in rupees (optional)
        </label>
        <input
          id={inputId}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError('');
          }}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className="mt-1 min-h-[44px] w-full rounded-md border border-gray-400 px-3 py-2 text-base"
        />
        {error && (
          <p id={errorId} role="alert" className="mt-1 text-sm font-medium text-red-700">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondary}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primary}>
            Mark as won
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onCancel,
  onConfirm,
  pending,
}: BaseProps & { title: string; body: string; confirmLabel: string; onConfirm: () => void }) {
  return (
    <Modal title={title} onClose={onCancel}>
      <p className="text-gray-800">{body}</p>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={secondary}>
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={pending}
          className="min-h-[44px] rounded-md bg-red-700 px-4 py-2 font-medium text-white hover:bg-red-800 disabled:opacity-60"
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
