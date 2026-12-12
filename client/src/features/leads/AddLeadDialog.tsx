import { useId, useRef, useState, type FormEvent } from 'react';
import { Modal } from '../../components/Modal';
import { useSingleFlight } from '../../hooks/useSingleFlight';
import { getApiError } from '../../lib/apiError';
import { newLeadKey, type NewLeadInput } from './api';
import { useCreateLead } from './hooks';
import { MANUAL_CHANNEL_LABEL } from './labels';
import {
  EMPTY_NEW_LEAD,
  serverFieldErrors,
  validateNewLead,
  type NewLeadErrors,
  type NewLeadField,
  type NewLeadForm,
} from './newLead';
import { MANUAL_CHANNELS, type LeadSummary } from './types';

const control =
  'mt-1 min-h-[44px] w-full rounded-md border border-gray-400 bg-white px-3 py-2 text-base';
const TIMELINES = [
  ['', 'Not asked'],
  ['immediate', 'As soon as possible'],
  ['within_3_months', 'Within 3 months'],
  ['later', 'Later than that'],
  ['unknown', 'Not sure'],
] as const;

interface Props {
  businessId: string;
  onClose: () => void;
  onCreated: (result: { lead: LeadSummary; created: boolean }) => void;
}

// What went wrong when the server answered with an error, in words a person can act on.
function problemFor(status: number | undefined, code: string, message: string): string {
  if (status === 403) return 'You do not have permission to add leads here.';
  if (status === 404) return 'This business could not be found. It may have been removed.';
  if (status === 409) return 'This business is archived, so leads cannot be added to it.';
  if (status === 429) return 'Too many requests. Wait a minute and try again.';
  if (code === 'NETWORK_ERROR' || (status ?? 0) >= 500) {
    return 'The lead may not have been saved. Press "Add lead" again: it will not create a second one.';
  }
  return message;
}

export function AddLeadDialog({ businessId, onClose, onCreated }: Props) {
  const [form, setForm] = useState<NewLeadForm>(EMPTY_NEW_LEAD);
  const [errors, setErrors] = useState<NewLeadErrors>({});
  const [problem, setProblem] = useState('');
  const run = useSingleFlight();
  const create = useCreateLead(businessId);
  // One key per attempt. It is kept across retries whose outcome is unknown (network, 5xx) so the
  // server can recognise the repeat; a clear refusal (4xx) means nothing was saved, so the next
  // press gets a fresh one.
  const keyRef = useRef<string | null>(null);
  const prefix = useId();
  const id = (field: NewLeadField) => `${prefix}-${field}`;

  const set = <K extends NewLeadField>(field: K, value: NewLeadForm[K]) => {
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  function focusFirst(found: NewLeadErrors) {
    const order: NewLeadField[] = [
      'name',
      'phone',
      'email',
      'channel',
      'budget',
      'timeline',
      'message',
    ];
    const first = order.find((f) => found[f]);
    if (first) document.getElementById(id(first))?.focus();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      setProblem('');
      const found = validateNewLead(form);
      setErrors(found);
      if (Object.keys(found).length > 0) {
        focusFirst(found);
        return;
      }
      keyRef.current ??= newLeadKey();
      try {
        const result = await create.mutateAsync({
          input: { ...form, channel: form.channel as NewLeadInput['channel'] },
          key: keyRef.current,
        });
        onCreated(result);
      } catch (err) {
        const e = getApiError(err);
        const unknownOutcome = e.code === 'NETWORK_ERROR' || (e.status ?? 0) >= 500;
        if (!unknownOutcome) keyRef.current = null;
        if (e.status === 400) {
          const { fields, other } = serverFieldErrors(e.details);
          setErrors(fields);
          focusFirst(fields);
          setProblem(
            Object.keys(fields).length > 0 && other.length === 0
              ? 'Please fix the highlighted fields.'
              : (other[0] ?? e.message),
          );
        } else {
          setProblem(problemFor(e.status, e.code, e.message));
        }
      }
    });
  }

  const field = (name: NewLeadField) => ({
    id: id(name),
    'aria-invalid': errors[name] ? true : undefined,
    'aria-describedby': errors[name] ? `${id(name)}-error` : undefined,
  });
  const fieldError = (name: NewLeadField) =>
    errors[name] ? (
      <p id={`${id(name)}-error`} className="mt-1 text-sm text-red-800">
        {errors[name]}
      </p>
    ) : null;

  return (
    <Modal title="Add a lead" onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <p className="text-sm text-gray-700">
          For an enquiry that did not come through the website form: a call, a visit, a message.
        </p>
        {problem && (
          <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-900">
            {problem}
          </p>
        )}

        <div>
          <label htmlFor={id('name')} className="block text-sm font-medium">
            Name <span aria-hidden="true">*</span>
          </label>
          <input
            {...field('name')}
            className={control}
            autoComplete="off"
            required
            maxLength={80}
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
          />
          {fieldError('name')}
        </div>

        <div>
          <label htmlFor={id('phone')} className="block text-sm font-medium">
            Phone
          </label>
          <input
            {...field('phone')}
            className={control}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={form.phone}
            onChange={(e) => set('phone', e.target.value)}
          />
          {fieldError('phone')}
        </div>

        <div>
          <label htmlFor={id('email')} className="block text-sm font-medium">
            Email (optional)
          </label>
          <input
            {...field('email')}
            className={control}
            type="email"
            autoComplete="off"
            value={form.email}
            onChange={(e) => set('email', e.target.value)}
          />
          {fieldError('email')}
        </div>

        <div>
          <label htmlFor={id('channel')} className="block text-sm font-medium">
            How did they get in touch? <span aria-hidden="true">*</span>
          </label>
          <select
            {...field('channel')}
            className={control}
            required
            value={form.channel}
            onChange={(e) => set('channel', e.target.value as NewLeadForm['channel'])}
          >
            <option value="">Choose…</option>
            {MANUAL_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {MANUAL_CHANNEL_LABEL[c]}
              </option>
            ))}
          </select>
          {fieldError('channel')}
        </div>

        <div>
          <label htmlFor={id('budget')} className="block text-sm font-medium">
            Budget (optional)
          </label>
          <input
            {...field('budget')}
            className={control}
            autoComplete="off"
            maxLength={40}
            value={form.budget}
            onChange={(e) => set('budget', e.target.value)}
          />
          {fieldError('budget')}
        </div>

        <div>
          <label htmlFor={id('timeline')} className="block text-sm font-medium">
            When do they want to start? (optional)
          </label>
          <select
            {...field('timeline')}
            className={control}
            value={form.timeline}
            onChange={(e) => set('timeline', e.target.value as NewLeadForm['timeline'])}
          >
            {TIMELINES.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
          {fieldError('timeline')}
        </div>

        <div>
          <label htmlFor={id('message')} className="block text-sm font-medium">
            What did they ask for? (optional)
          </label>
          <textarea
            {...field('message')}
            className={control}
            rows={4}
            maxLength={2000}
            value={form.message}
            onChange={(e) => set('message', e.target.value)}
          />
          {fieldError('message')}
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-md border border-gray-500 bg-white px-4 py-2 font-medium hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={create.isPending}
            className="min-h-[44px] rounded-md bg-orange-700 px-4 py-2 font-medium text-white hover:bg-orange-800 disabled:opacity-60"
          >
            {create.isPending ? 'Adding…' : 'Add lead'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
