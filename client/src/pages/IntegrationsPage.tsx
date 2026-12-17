import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { SettingsTabs } from '../components/SettingsTabs';
import { Modal } from '../components/Modal';
import { PageLoading } from '../components/PageLoading';
import { BUSINESS_PARAM, useSelectedBusiness } from '../features/app/useSelectedBusiness';
import * as api from '../features/integrations/api';
import { listLeads, DEFAULT_FILTERS } from '../features/leads/api';
import { getApiError } from '../lib/apiError';
import { formatDateTime } from '../lib/time';

const btn =
  'min-h-[44px] rounded-md border border-gray-500 bg-white px-4 py-2 font-medium hover:bg-gray-100 disabled:opacity-60';
const primary =
  'min-h-[44px] rounded-md bg-orange-700 px-4 py-2 font-medium text-white hover:bg-orange-800 disabled:opacity-60';
const card = 'rounded-lg border border-gray-200 bg-white p-4';

export function IntegrationsPage() {
  const { businessId } = useSelectedBusiness();
  const key = ['settings', businessId, 'integrations'] as const;
  const query = useQuery({
    queryKey: key,
    enabled: Boolean(businessId),
    queryFn: () => api.getMeta(businessId!),
  });

  if (!businessId) {
    return (
      <section>
        <h1 className="text-2xl font-semibold">Integrations</h1>
        <p className="mt-2 text-gray-700">
          Choose a business in the switcher to see its integrations.
        </p>
      </section>
    );
  }
  if (query.isPending) return <PageLoading />;
  if (query.isError) {
    return (
      <section>
        <h1 className="text-2xl font-semibold">Integrations</h1>
        <p role="alert" className="mt-2 text-red-800">
          {getApiError(query.error).message}{' '}
          <button type="button" className="underline" onClick={() => void query.refetch()}>
            Try again
          </button>
        </p>
      </section>
    );
  }
  // key: a different business starts clean, so one business's secret can never sit on another's page.
  return <MetaPanel key={businessId} businessId={businessId} settingsKey={key} meta={query.data} />;
}

function MetaPanel({
  businessId,
  settingsKey,
  meta,
}: {
  businessId: string;
  settingsKey: readonly unknown[];
  meta: api.MetaSettings;
}) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [understood, setUnderstood] = useState(false);
  // The secret lives ONLY here, in this component's state: never in the query cache, never in
  // storage. Dismissing it, leaving the page or switching business drops it for good.
  const [secret, setSecret] = useState<string | null>(null);
  const [testLead, setTestLead] = useState<{ name: string; id: string } | null>(null);
  const checkId = useId();

  const fail = (err: unknown) => {
    setNotice('');
    setProblem(getApiError(err).message);
  };

  const rotate = useMutation({
    mutationFn: () => api.rotateMetaSecret(businessId),
    onSuccess: ({ secret: fresh, ...rest }) => {
      setConfirming(false);
      setUnderstood(false);
      setSecret(fresh);
      queryClient.setQueryData(settingsKey, rest); // the cache never holds the secret
      setProblem('');
      setNotice('A new signing secret was created. Copy it now: it is shown only once.');
    },
    onError: (err) => {
      setConfirming(false);
      fail(err);
    },
  });

  const send = useMutation({
    mutationFn: async () => {
      const result = await api.sendTestLead(businessId);
      void queryClient.invalidateQueries({ queryKey: ['leads', businessId] });
      // The simulator answers with counts; the new lead is the newest one in the inbox.
      const newest = await listLeads(businessId, { ...DEFAULT_FILTERS, sort: 'newest' }, 1, 1);
      return { result, lead: newest.data[0] ?? null };
    },
    onSuccess: ({ result, lead }) => {
      setProblem('');
      if (result.created > 0 && lead) {
        setTestLead({ name: lead.contact.name, id: lead.id });
        setNotice('Test lead received. It is marked as a simulated Meta lead.');
      } else {
        setTestLead(null);
        setNotice('The simulator sent a lead, but it was not new, so nothing was added.');
      }
    },
    onError: fail,
  });

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setProblem('');
      setNotice(`${what} copied.`);
    } catch {
      setNotice('');
      setProblem('Could not copy automatically. Select the text and press Ctrl+C.');
    }
  }

  return (
    <section className="space-y-4">
      <SettingsTabs />
      <h1 className="text-2xl font-semibold">Integrations</h1>
      <p className="rounded-md border border-amber-700 bg-amber-50 p-3 text-sm font-medium text-amber-950">
        Simulated Meta Lead Ads, not connected to real Meta. Nothing here talks to Facebook or
        Instagram; it shows how a real connection would work.
      </p>

      <div role="status" aria-live="polite" className="sr-only">
        {notice}
      </div>
      {notice && <p className="text-sm font-medium text-green-900">{notice}</p>}
      {problem && (
        <div role="alert" className="rounded-md border border-red-600 bg-red-50 p-3 text-sm">
          {problem}
        </div>
      )}

      <div className={`${card} space-y-3`}>
        <h2 className="text-lg font-semibold">Webhook (simulated)</h2>
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="font-medium">Webhook URL</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2">
              <code className="break-all rounded bg-gray-100 px-2 py-1">
                {meta.webhookUrl ?? meta.webhookPath}
              </code>
              <button
                type="button"
                className={btn}
                onClick={() => void copy(meta.webhookUrl ?? meta.webhookPath, 'Webhook URL')}
              >
                Copy URL
              </button>
            </dd>
            {!meta.webhookUrl && (
              <dd className="mt-1 text-xs text-gray-700">
                This server does not know its public address, so only the path is shown. Put your
                API address in front of it.
              </dd>
            )}
          </div>
          <div>
            <dt className="font-medium">Verify token</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2">
              <code className="break-all rounded bg-gray-100 px-2 py-1">{meta.verifyToken}</code>
              <button
                type="button"
                className={btn}
                onClick={() => void copy(meta.verifyToken, 'Verify token')}
              >
                Copy token
              </button>
            </dd>
          </div>
          <div>
            <dt className="font-medium">Signing secret</dt>
            <dd className="mt-1">
              {secret ? (
                <div className="space-y-2 rounded-md border border-orange-700 bg-orange-50 p-3">
                  <p className="font-medium">Copy this secret now. It will not be shown again.</p>
                  <code className="block break-all rounded bg-white px-2 py-1">{secret}</code>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={btn}
                      onClick={() => void copy(secret, 'Secret')}
                    >
                      Copy secret
                    </button>
                    <button
                      type="button"
                      className={primary}
                      onClick={() => {
                        setSecret(null);
                        setNotice('Secret hidden. It cannot be shown again.');
                      }}
                    >
                      I&rsquo;ve saved it
                    </button>
                  </div>
                </div>
              ) : meta.configured ? (
                <span>
                  <code className="rounded bg-gray-100 px-2 py-1">{meta.secretHint}</code>
                  {meta.secretRotatedAt && (
                    <span className="ml-2 text-xs text-gray-700">
                      created {formatDateTime(meta.secretRotatedAt)}
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-gray-800">
                  No secret yet. Create one to sign webhook calls.
                </span>
              )}
            </dd>
          </div>
        </dl>
        <div>
          <button
            type="button"
            className={btn}
            disabled={rotate.isPending}
            onClick={() => setConfirming(true)}
          >
            {meta.configured ? 'Rotate secret' : 'Create secret'}
          </button>
        </div>
      </div>

      <div className={`${card} space-y-2`}>
        <h2 className="text-lg font-semibold">Send a test lead</h2>
        <p className="text-sm text-gray-800">
          Sends a made-up lead through this same webhook, signed with your secret, so you can see it
          arrive.
        </p>
        <button
          type="button"
          className={primary}
          disabled={!meta.configured || send.isPending}
          onClick={() => send.mutate()}
        >
          {send.isPending ? 'Sending…' : 'Send test lead'}
        </button>
        {!meta.configured && <p className="text-xs text-gray-700">Create a secret first.</p>}
        {testLead && (
          <p className="text-sm">
            New lead: <strong>{testLead.name}</strong>{' '}
            <Link
              className="text-orange-800 underline"
              to={`/app/leads/${testLead.id}?${BUSINESS_PARAM}=${businessId}`}
            >
              Open it
            </Link>
          </p>
        )}
      </div>

      {confirming && (
        <Modal
          title={meta.configured ? 'Replace the signing secret?' : 'Create a signing secret?'}
          onClose={() => setConfirming(false)}
        >
          <div className="space-y-3 text-sm">
            {meta.configured && (
              <p>
                The old secret stops working at once. Anything that signs with it will be rejected
                until you give it the new one.
              </p>
            )}
            <p>The new secret is shown once. Save it somewhere safe before you close it.</p>
            <label htmlFor={checkId} className="flex min-h-[44px] items-start gap-3">
              <input
                id={checkId}
                type="checkbox"
                className="mt-1 h-5 w-5"
                checked={understood}
                onChange={(e) => setUnderstood(e.target.checked)}
              />
              <span>I understand.</span>
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setConfirming(false)}>
                Cancel
              </button>
              <button
                type="button"
                className={primary}
                disabled={!understood || rotate.isPending}
                onClick={() => rotate.mutate()}
              >
                {meta.configured ? 'Replace secret' : 'Create secret'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
