import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState, type FormEvent } from 'react';
import { SettingsTabs } from '../components/SettingsTabs';
import { Modal } from '../components/Modal';
import { PageLoading } from '../components/PageLoading';
import { useSelectedBusiness } from '../features/app/useSelectedBusiness';
import * as api from '../features/forms/api';
import { getApiError } from '../lib/apiError';

const btn =
  'min-h-[44px] rounded-md border border-gray-500 bg-white px-4 py-2 font-medium hover:bg-gray-100 disabled:opacity-60';
const primary =
  'min-h-[44px] rounded-md bg-orange-700 px-4 py-2 font-medium text-white hover:bg-orange-800 disabled:opacity-60';
const card = 'rounded-lg border border-gray-200 bg-white p-4';

export function FormSettingsPage() {
  const { businessId } = useSelectedBusiness();
  const key = ['settings', businessId, 'form'] as const;
  const query = useQuery({
    queryKey: key,
    enabled: Boolean(businessId),
    queryFn: () => api.getFormSettings(businessId!),
  });

  if (!businessId) {
    return (
      <section>
        <h1 className="text-2xl font-semibold">Form settings</h1>
        <p className="mt-2 text-gray-700">Choose a business in the switcher to edit its form.</p>
      </section>
    );
  }
  if (query.isPending) return <PageLoading />;
  if (query.isError) {
    return (
      <section>
        <h1 className="text-2xl font-semibold">Form settings</h1>
        <p role="alert" className="mt-2 text-red-800">
          {getApiError(query.error).message}{' '}
          <button type="button" className="underline" onClick={() => void query.refetch()}>
            Try again
          </button>
        </p>
      </section>
    );
  }
  // key: a different business starts from its own saved values, never the previous one's.
  return (
    <FormSettingsEditor
      key={businessId}
      businessId={businessId}
      settingsKey={key}
      settings={query.data}
    />
  );
}

function FormSettingsEditor({
  businessId,
  settingsKey,
  settings,
}: {
  businessId: string;
  settingsKey: readonly unknown[];
  settings: api.FormSettings;
}) {
  const queryClient = useQueryClient();
  const ids = { consent: useId(), key: useId() };
  const [isEnabled, setIsEnabled] = useState(settings.isEnabled);
  const [askBudget, setAskBudget] = useState(settings.askBudget);
  const [askTimeline, setAskTimeline] = useState(settings.askTimeline);
  const [consent, setConsent] = useState(settings.consentText ?? '');
  const [consentError, setConsentError] = useState('');
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [rotating, setRotating] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [justRotated, setJustRotated] = useState(false);
  const snippetRef = useRef<HTMLPreElement>(null);

  const trimmed = consent.trim();
  const textChanged = trimmed !== (settings.consentText ?? '');
  const accept = (fresh: api.FormSettings, message: string) => {
    queryClient.setQueryData(settingsKey, fresh);
    setProblem('');
    setNotice(message);
  };
  const fail = (err: unknown) => {
    setNotice('');
    setProblem(getApiError(err).message);
  };

  const save = useMutation({
    mutationFn: () =>
      api.updateFormSettings(businessId, {
        isEnabled,
        askBudget,
        askTimeline,
        consentText: trimmed === '' ? null : trimmed,
      }),
    onSuccess: (fresh) =>
      accept(
        fresh,
        fresh.consentVersion !== settings.consentVersion
          ? `Saved. The consent wording is now version ${fresh.consentVersion}.`
          : 'Saved.',
      ),
    onError: fail,
  });
  const rotate = useMutation({
    mutationFn: () => api.rotateFormKey(businessId),
    onSuccess: (fresh) => {
      setRotating(false);
      setUnderstood(false);
      setJustRotated(true);
      accept(fresh, 'The form key was replaced. Copy the new snippet below.');
    },
    onError: (err) => {
      setRotating(false);
      fail(err);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed !== '' && (trimmed.length < 10 || trimmed.length > 400)) {
      setConsentError(
        'Use between 10 and 400 characters, or leave it empty for the standard wording.',
      );
      return;
    }
    setConsentError('');
    save.mutate();
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setProblem('');
      setNotice(`${what} copied.`);
    } catch {
      // No clipboard access (older browser, insecure page): select the text so Ctrl+C works.
      const node = snippetRef.current;
      if (node) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
      setNotice('');
      setProblem('Could not copy automatically. The snippet is selected, so press Ctrl+C.');
    }
  }

  return (
    <section className="space-y-4">
      <SettingsTabs />
      <h1 className="text-2xl font-semibold">Form settings</h1>
      <div role="status" aria-live="polite" className="sr-only">
        {notice}
      </div>
      {notice && <p className="text-sm font-medium text-green-900">{notice}</p>}
      {problem && (
        <div role="alert" className="rounded-md border border-red-600 bg-red-50 p-3 text-sm">
          {problem}
        </div>
      )}

      <form onSubmit={submit} className={`${card} space-y-4`} noValidate>
        <h2 className="text-lg font-semibold">Your enquiry form</h2>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Form options</legend>
          <label className="flex min-h-[44px] items-center gap-3">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={isEnabled}
              onChange={(e) => setIsEnabled(e.target.checked)}
            />
            Form is switched on (turned off, the link and embeds show “not available”)
          </label>
          <label className="flex min-h-[44px] items-center gap-3">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={askBudget}
              onChange={(e) => setAskBudget(e.target.checked)}
            />
            Ask for a budget
          </label>
          <label className="flex min-h-[44px] items-center gap-3">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={askTimeline}
              onChange={(e) => setAskTimeline(e.target.checked)}
            />
            Ask when they want to start
          </label>
        </fieldset>

        <div>
          <label htmlFor={ids.consent} className="block text-sm font-medium">
            Consent wording (shown next to the tick box)
          </label>
          <textarea
            id={ids.consent}
            rows={3}
            maxLength={400}
            value={consent}
            placeholder={settings.effectiveConsentText}
            onChange={(e) => {
              setConsent(e.target.value);
              setConsentError('');
            }}
            aria-invalid={Boolean(consentError)}
            aria-describedby={`${ids.consent}-help${consentError ? ` ${ids.consent}-error` : ''}`}
            className="mt-1 w-full rounded-md border border-gray-400 px-3 py-2 text-base"
          />
          <p id={`${ids.consent}-help`} className="mt-1 text-sm text-gray-700">
            Current version: <strong>{settings.consentVersion}</strong>. Leave empty to use the
            standard wording. Saving a changed text raises the version, and every new lead records
            which version the person saw.
            {textChanged && (
              <strong className="block text-amber-900">
                You changed the wording: saving will make it version {settings.consentVersion + 1}.
              </strong>
            )}
          </p>
          {consentError && (
            <p
              id={`${ids.consent}-error`}
              role="alert"
              className="mt-1 text-sm font-medium text-red-700"
            >
              {consentError}
            </p>
          )}
        </div>
        <button type="submit" className={primary} disabled={save.isPending}>
          Save settings
        </button>
      </form>

      <div className={card}>
        <h2 className="text-lg font-semibold">Put the form on your website</h2>
        {justRotated && (
          <p className="mt-1 rounded-md border border-amber-700 bg-amber-50 p-2 text-sm">
            This is the new snippet. Anything using the old one has stopped working.
          </p>
        )}
        <p className="mt-2 text-sm text-gray-800">Paste this where the form should appear:</p>
        <pre
          ref={snippetRef}
          tabIndex={0}
          aria-label="Embed snippet"
          className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-gray-900 p-3 text-sm text-gray-50"
        >
          {settings.snippet}
        </pre>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={btn}
            onClick={() => void copy(settings.snippet, 'Snippet')}
          >
            Copy snippet
          </button>
          <button
            type="button"
            className={btn}
            onClick={() => void copy(settings.hostedUrl, 'Link')}
          >
            Copy link
          </button>
          <a
            href={settings.hostedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center text-orange-900 underline"
          >
            Open the hosted form
          </a>
        </div>
      </div>

      <div className={card}>
        <h2 className="text-lg font-semibold">Replace the form key</h2>
        <p className="mt-1 text-sm text-gray-800">
          Do this if the link was shared somewhere it should not be. The old key stops working at
          once, and every website using the old snippet must be updated.
        </p>
        <button
          type="button"
          className={`${btn} mt-2 border-red-700 text-red-900`}
          onClick={() => setRotating(true)}
        >
          Replace form key…
        </button>
      </div>

      {rotating && (
        <Modal
          title="Replace the form key?"
          onClose={() => {
            setRotating(false);
            setUnderstood(false);
          }}
        >
          <p className="text-sm text-gray-900">
            <strong>Existing embedded snippets and links will stop working</strong> and visitors
            will see “not available” until you replace them with the new snippet. Leads you already
            have are not affected.
          </p>
          <label className="mt-3 flex min-h-[44px] items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1 h-5 w-5"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
            />
            I understand that the old link and snippet will stop working.
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              className={btn}
              onClick={() => {
                setRotating(false);
                setUnderstood(false);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!understood || rotate.isPending}
              onClick={() => rotate.mutate()}
              className="min-h-[44px] rounded-md bg-red-700 px-4 py-2 font-medium text-white hover:bg-red-800 disabled:opacity-60"
            >
              Replace key
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
