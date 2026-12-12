import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { readAttribution } from './params';
import {
  fetchForm,
  newIdempotencyKey,
  submitForm,
  type FormConfig,
  type SubmitResult,
} from './publicApi';
import { useFrameResize } from './useFrameResize';
import {
  FIELD_ORDER,
  validateForm,
  type FieldErrors,
  type FieldName,
  type FormValues,
} from './validation';

// The server flags a submission "too fast" when its render token is younger than 3 seconds. After
// an expired token we fetch a fresh one, so we wait a little longer than that before retrying;
// otherwise a real person's lead would be filed as spam.
export const RETRY_AFTER_REFRESH_MS = 3300;

type Phase =
  | { name: 'loading' }
  | { name: 'unavailable' }
  | { name: 'load_error'; message: string }
  | { name: 'ready'; config: FormConfig }
  | { name: 'done'; businessName: string };

const EMPTY: FormValues = {
  name: '',
  phone: '',
  email: '',
  message: '',
  budget: '',
  timeline: '',
  consent: false,
};

const TIMELINES = [
  ['', 'Not sure yet'],
  ['immediate', 'As soon as possible'],
  ['within_3_months', 'Within 3 months'],
  ['later', 'Later than that'],
] as const;

// Off-screen rather than display:none (bots skip display:none fields). Also aria-hidden and
// untabbable, so neither sighted people nor assistive technology ever meet it.
const HONEYPOT_STYLE = {
  position: 'absolute',
  left: '-10000px',
  top: 'auto',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
} as const;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const MESSAGES: Record<'network' | 'rate_limited' | 'server' | 'not_found' | 'expired', string> = {
  network:
    'We could not reach the server. Check your internet connection, then press Send again. Your answers are still here.',
  rate_limited:
    'Too many messages have been sent from this connection. Please wait a while and try again.',
  server: 'Something went wrong on our side. Please try again in a moment.',
  not_found: 'This form is no longer available.',
  expired: 'This form timed out. Please reload the page and send again.',
};

export function HostedForm({ formKey, search }: { formKey: string; search: string }) {
  const [phase, setPhase] = useState<Phase>({ name: 'loading' });
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [honeypot, setHoneypot] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  const tokenRef = useRef('');
  const keyRef = useRef<string | null>(null); // the idempotency key of the current attempt
  const wrapperRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const baseId = useId();

  useFrameResize(wrapperRef);

  useEffect(() => {
    let cancelled = false;
    void fetchForm(formKey).then((result) => {
      if (cancelled) return;
      if (result.kind === 'ok') {
        tokenRef.current = result.config.renderToken;
        setPhase({ name: 'ready', config: result.config });
      } else if (result.kind === 'not_found') {
        setPhase({ name: 'unavailable' });
      } else {
        setPhase({
          name: 'load_error',
          message: result.kind === 'rate_limited' ? MESSAGES.rate_limited : MESSAGES.network,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [formKey, reloadCount]);

  useEffect(() => {
    if (phase.name === 'done') headingRef.current?.focus();
  }, [phase.name]);

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    if (key in errors) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  function focusFirst(found: FieldErrors) {
    const first = FIELD_ORDER.find((f) => found[f]);
    if (first) document.getElementById(`${baseId}-${first}`)?.focus();
  }

  function payload(config: FormConfig) {
    const email = values.email.trim();
    const budget = values.budget.trim();
    return {
      contact: { name: values.name.trim(), phone: values.phone.trim(), ...(email && { email }) },
      message: values.message.trim(),
      ...(config.form.askBudget && budget && { budget }),
      ...(config.form.askTimeline && values.timeline && { timeline: values.timeline }),
      consent: true as const,
      consentVersion: config.form.consentVersion,
      renderToken: tokenRef.current,
      ...(honeypot && { companyUrl: honeypot }),
      attribution: readAttribution(search),
    };
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (phase.name !== 'ready' || pending) return;
    const config = phase.config;
    const found = validateForm(values);
    setErrors(found);
    setFormError('');
    if (Object.keys(found).length > 0) {
      setFormError('Please fix the highlighted fields.');
      focusFirst(found);
      return;
    }

    setPending(true);
    keyRef.current ??= newIdempotencyKey(); // stays the same for every retry of this attempt
    const key = keyRef.current;
    let result: SubmitResult = await submitForm(formKey, key, payload(config));

    if (result.kind === 'expired') {
      // The page was open for a long time. Get a new token and try once more, with the same key.
      setStatus('Refreshing the form, one moment…');
      const fresh = await fetchForm(formKey);
      if (fresh.kind === 'ok') {
        tokenRef.current = fresh.config.renderToken;
        await sleep(RETRY_AFTER_REFRESH_MS);
        result = await submitForm(formKey, key, payload(config));
      } else {
        result = { kind: fresh.kind === 'not_found' ? 'not_found' : 'network' };
      }
      setStatus('');
    }

    setPending(false);
    if (result.kind === 'ok') {
      keyRef.current = null;
      setPhase({ name: 'done', businessName: config.business.name });
    } else if (result.kind === 'invalid') {
      keyRef.current = null; // the server rejected it, so the next press is a new attempt
      setErrors(result.fieldErrors);
      setFormError('Please fix the highlighted fields.');
      focusFirst(result.fieldErrors);
    } else {
      if (result.kind === 'rate_limited' || result.kind === 'not_found') keyRef.current = null;
      setFormError(MESSAGES[result.kind]);
    }
  }

  const fieldProps = (name: FieldName) => {
    const id = `${baseId}-${name}`;
    return {
      id,
      'aria-invalid': Boolean(errors[name]),
      'aria-describedby': errors[name] ? `${id}-error` : undefined,
    };
  };
  const errorText = (name: FieldName) =>
    errors[name] ? (
      <p id={`${baseId}-${name}-error`} className="mt-1 text-sm font-medium text-red-700">
        {errors[name]}
      </p>
    ) : null;
  const input =
    'mt-1 block w-full rounded-md border border-gray-400 px-3 py-2 text-base aria-[invalid=true]:border-red-600';
  const label = 'block text-sm font-medium text-gray-900';

  let body;
  if (phase.name === 'loading') {
    body = (
      <p role="status" className="py-8 text-gray-700">
        Loading the form…
      </p>
    );
  } else if (phase.name === 'unavailable') {
    body = (
      <div className="py-8">
        <h1 className="text-xl font-semibold">This form is not available</h1>
        <p className="mt-2 text-gray-700">Please contact the business directly.</p>
      </div>
    );
  } else if (phase.name === 'load_error') {
    body = (
      <div className="py-8">
        <p role="alert" className="text-gray-900">
          {phase.message}
        </p>
        <button
          type="button"
          onClick={() => {
            setPhase({ name: 'loading' });
            setReloadCount((n) => n + 1);
          }}
          className="mt-4 rounded-md bg-orange-700 px-4 py-2 font-medium text-white hover:bg-orange-800"
        >
          Try again
        </button>
      </div>
    );
  } else if (phase.name === 'done') {
    body = (
      <div className="py-8" role="status">
        <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
          Thank you
        </h1>
        <p className="mt-2 text-gray-800">
          {phase.businessName} has received your message and will get back to you soon.
        </p>
      </div>
    );
  } else {
    const { config } = phase;
    body = (
      <form onSubmit={(e) => void onSubmit(e)} noValidate aria-busy={pending}>
        <h1 className="text-xl font-semibold">Contact {config.business.name}</h1>
        <p className="mt-1 text-sm text-gray-700">Fields marked * are required.</p>

        {formError && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-red-600 bg-red-50 p-3 text-sm text-red-900"
          >
            {formError}
          </div>
        )}

        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor={`${baseId}-name`} className={label}>
              Your name *
            </label>
            <input
              {...fieldProps('name')}
              type="text"
              name="name"
              autoComplete="name"
              maxLength={80}
              required
              aria-required="true"
              value={values.name}
              onChange={(e) => set('name', e.target.value)}
              className={input}
            />
            {errorText('name')}
          </div>
          <div>
            <label htmlFor={`${baseId}-phone`} className={label}>
              Phone number *
            </label>
            <input
              {...fieldProps('phone')}
              type="tel"
              name="phone"
              inputMode="tel"
              autoComplete="tel"
              maxLength={30}
              required
              aria-required="true"
              value={values.phone}
              onChange={(e) => set('phone', e.target.value)}
              className={input}
            />
            {errorText('phone')}
          </div>
          <div>
            <label htmlFor={`${baseId}-email`} className={label}>
              Email (optional)
            </label>
            <input
              {...fieldProps('email')}
              type="email"
              name="email"
              autoComplete="email"
              maxLength={254}
              value={values.email}
              onChange={(e) => set('email', e.target.value)}
              className={input}
            />
            {errorText('email')}
          </div>
          <div>
            <label htmlFor={`${baseId}-message`} className={label}>
              What are you looking for? *
            </label>
            <textarea
              {...fieldProps('message')}
              name="message"
              rows={4}
              maxLength={2000}
              required
              aria-required="true"
              value={values.message}
              onChange={(e) => set('message', e.target.value)}
              className={input}
            />
            {errorText('message')}
          </div>
          {config.form.askBudget && (
            <div>
              <label htmlFor={`${baseId}-budget`} className={label}>
                Budget (optional)
              </label>
              <input
                {...fieldProps('budget')}
                type="text"
                name="budget"
                maxLength={40}
                value={values.budget}
                onChange={(e) => set('budget', e.target.value)}
                className={input}
              />
              {errorText('budget')}
            </div>
          )}
          {config.form.askTimeline && (
            <div>
              <label htmlFor={`${baseId}-timeline`} className={label}>
                When do you want to start? (optional)
              </label>
              <select
                id={`${baseId}-timeline`}
                name="timeline"
                value={values.timeline}
                onChange={(e) => set('timeline', e.target.value)}
                className={input}
              >
                {TIMELINES.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <div className="flex items-start gap-3">
              <input
                {...fieldProps('consent')}
                type="checkbox"
                name="consent"
                required
                aria-required="true"
                checked={values.consent}
                onChange={(e) => set('consent', e.target.checked)}
                className="mt-1 h-5 w-5 shrink-0"
              />
              <label htmlFor={`${baseId}-consent`} className="text-sm text-gray-900">
                {config.form.consentText} *
              </label>
            </div>
            {errorText('consent')}
          </div>

          <div aria-hidden="true" style={HONEYPOT_STYLE}>
            <label htmlFor={`${baseId}-company`}>Company website</label>
            <input
              id={`${baseId}-company`}
              type="text"
              name="companyUrl"
              tabIndex={-1}
              autoComplete="off"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
            />
          </div>

          {config.demo && (
            <p
              id={`${baseId}-demo`}
              role="note"
              className="rounded-md border border-amber-700 bg-amber-50 p-3 text-sm font-medium text-amber-950"
            >
              Demo form. Please don&apos;t enter real personal details.
            </p>
          )}
          <button
            type="submit"
            disabled={pending}
            aria-describedby={config.demo ? `${baseId}-demo` : undefined}
            className="w-full rounded-md bg-orange-700 px-4 py-3 text-base font-medium text-white hover:bg-orange-800 disabled:cursor-not-allowed disabled:opacity-70"
          >
            {pending ? 'Sending…' : 'Send'}
          </button>
          <p role="status" aria-live="polite" className="text-sm text-gray-700">
            {status}
          </p>
        </div>
      </form>
    );
  }

  // The wrapper has no viewport-based height (no min-h-screen), see useFrameResize.
  return (
    <div ref={wrapperRef} className="mx-auto max-w-lg p-4">
      {body}
    </div>
  );
}
