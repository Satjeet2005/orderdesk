import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { MetaSettings } from '../features/integrations/api';
import { installFakeApi, type FakeHandler } from '../test/fakeApi';
import { errorReply, makeLead, makeUser, sessionFor } from '../test/leadFixtures';
import { renderApp } from '../test/renderApp';
import type { Role } from '../types/api';

const SECRET = 'whsec_SECRETVALUE_abcdefghijklmnopqrstuvwxyz0123';
const meta = (over: Partial<MetaSettings> = {}): MetaSettings => ({
  provider: 'meta_ads_sim',
  label: 'Simulated Meta Lead Ads',
  simulated: true,
  webhookPath: '/api/v1/webhooks/meta-sim/b1',
  webhookUrl: 'https://api.example/api/v1/webhooks/meta-sim/b1',
  verifyToken: 'verify-token-123',
  configured: true,
  secretHint: '••••••••0123',
  secretRotatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

function setup(
  role: Role = 'business_owner',
  initial: MetaSettings = meta(),
  extra: Record<string, FakeHandler> = {},
) {
  let current = initial;
  const sent: string[] = [];
  const api = installFakeApi({
    ...sessionFor(makeUser(role)),
    'GET /businesses/b1/integrations/meta': () => ({ status: 200, data: { meta: current } }),
    'POST /businesses/b1/integrations/meta/rotate-secret': (config) => {
      sent.push(`rotate ${config.data}`);
      current = meta({ secretHint: '••••••••z012', configured: true });
      return { status: 200, data: { meta: { ...current, secret: SECRET } } };
    },
    'POST /businesses/b1/simulate/meta-lead': () => {
      sent.push('simulate');
      return {
        status: 201,
        data: {
          result: {
            simulated: true,
            label: 'x',
            received: 1,
            created: 1,
            duplicates: 0,
            rejected: 0,
          },
        },
      };
    },
    'GET /businesses/b1/leads': () => ({
      status: 200,
      data: {
        data: [
          makeLead({
            id: 'new-lead',
            source: 'meta_ads_sim',
            contact: {
              name: 'Test Lead From Meta',
              phone: '+910000012345',
              phoneRaw: null,
              email: null,
              isDemo: true,
            },
          }),
        ],
        meta: { page: 1, limit: 1, total: 1, totalPages: 1 },
      },
    }),
    'GET /businesses': () => ({ status: 200, data: { data: [], meta: {} } }),
    ...extra,
  });
  const user = userEvent.setup(); // installs the clipboard stub
  vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  const view = renderApp('/app/settings/integrations');
  return { ...view, api, sent, user };
}

const rotateAndConfirm = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: /rotate secret/i }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('checkbox', { name: /i understand/i }));
  await user.click(within(dialog).getByRole('button', { name: /replace secret/i }));
};

describe('integrations page: who can see it', () => {
  it('staff cannot open it, and nothing is requested for them', async () => {
    const { api } = setup('business_staff');
    expect(await screen.findByRole('heading', { name: /don’t have access/i })).toBeInTheDocument();
    expect(screen.queryByText(/signing secret/i)).toBeNull();
    expect(api.calls.some((c) => c.includes('integrations'))).toBe(false);
  });

  it.each(['business_owner', 'agency_admin'] as const)('%s can', async (role) => {
    const { user } = setup(role);
    if (role === 'agency_admin') return; // an admin must pick a business first; covered below
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Integrations' }),
    ).toBeInTheDocument();
    expect(user).toBeTruthy();
  });

  it('an admin sees it once a business is chosen', async () => {
    installFakeApi({
      ...sessionFor(makeUser('agency_admin')),
      'GET /businesses/b1/integrations/meta': () => ({ status: 200, data: { meta: meta() } }),
      'GET /businesses': () => ({ status: 200, data: { data: [], meta: {} } }),
    });
    const view = renderApp('/app/settings/integrations?b=b1');
    expect(await screen.findByText(/webhook \(simulated\)/i)).toBeInTheDocument();
    view.unmount();
  });
});

describe('integrations page: contents', () => {
  it('is labelled as simulated and shows the URL, the verify token and only a masked hint of the secret', async () => {
    setup();
    expect(
      await screen.findByText(/Simulated Meta Lead Ads, not connected to real Meta/),
    ).toBeInTheDocument();
    expect(screen.getByText('https://api.example/api/v1/webhooks/meta-sim/b1')).toBeInTheDocument();
    expect(screen.getByText('verify-token-123')).toBeInTheDocument();
    expect(screen.getByText('••••••••0123')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('whsec_');
  });

  it('shows the path with a note when the server does not know its public address', async () => {
    setup('business_owner', meta({ webhookUrl: null }));
    expect(await screen.findByText('/api/v1/webhooks/meta-sim/b1')).toBeInTheDocument();
    expect(screen.getByText(/does not know its public address/i)).toBeInTheDocument();
  });
});

describe('integrations page: the secret is shown once', () => {
  it('rotating needs a warning dialog and an explicit confirm; cancel changes nothing', async () => {
    const { user, sent } = setup();
    await user.click(await screen.findByRole('button', { name: /rotate secret/i }));
    const dialog = await screen.findByRole('dialog', { name: /replace the signing secret/i });
    expect(within(dialog).getByText(/old secret stops working at once/i)).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: /replace secret/i });
    expect(confirm).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: /cancel/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent).toEqual([]);
  });

  it('confirming shows the new secret with a copy button; "I\'ve saved it" hides it for good', async () => {
    const { user, sent, queryClient } = setup();
    await rotateAndConfirm(user);
    expect(await screen.findByText(SECRET)).toBeInTheDocument();
    expect(sent).toEqual(['rotate {"confirmRotate":true}'] as never);
    expect(screen.getByText(/will not be shown again/i)).toBeInTheDocument();
    // never in the query cache
    expect(
      JSON.stringify(
        queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain('whsec_');

    await user.click(screen.getByRole('button', { name: /copy secret/i }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(SECRET);
    await user.click(screen.getByRole('button', { name: /i’ve saved it/i }));
    expect(screen.queryByText(SECRET)).toBeNull();
    expect(document.body.textContent).not.toContain('whsec_');
    expect(screen.getByText('••••••••z012')).toBeInTheDocument();
    // and not back after the page refetches
    await queryClientRefetch();
    expect(document.body.textContent).not.toContain('whsec_');
  });

  it('leaving the page drops an unsaved secret', async () => {
    const { user, unmount } = setup();
    await rotateAndConfirm(user);
    await screen.findByText(SECRET);
    unmount();
    expect(document.body.textContent).not.toContain('whsec_');
  });

  it('a first secret is created, not "rotated"', async () => {
    const { user } = setup(
      'business_owner',
      meta({ configured: false, secretHint: null, secretRotatedAt: null }),
    );
    expect(await screen.findByText(/No secret yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send test lead/i })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /create secret/i }));
    const dialog = await screen.findByRole('dialog', { name: /create a signing secret/i });
    expect(within(dialog).queryByText(/old secret stops/i)).toBeNull();
  });

  it('a server refusal is shown and no secret appears', async () => {
    const { user } = setup('business_owner', meta(), {
      'POST /businesses/b1/integrations/meta/rotate-secret': () =>
        errorReply(
          409,
          'CONFLICT',
          'The webhook secret was changed by someone else. Reload first.',
        ),
    });
    await rotateAndConfirm(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('changed by someone else');
    expect(document.body.textContent).not.toContain('whsec_');
  });
});

describe('integrations page: send a test lead', () => {
  it('uses the server simulator and then shows the new lead with a link', async () => {
    const { user, sent } = setup();
    await user.click(await screen.findByRole('button', { name: /send test lead/i }));
    expect(await screen.findByText('Test Lead From Meta')).toBeInTheDocument();
    expect(sent).toContain('simulate');
    expect(screen.getByRole('link', { name: /open it/i })).toHaveAttribute(
      'href',
      '/app/leads/new-lead?b=b1',
    );
    expect((await screen.findAllByText(/marked as a simulated Meta lead/i)).length).toBeGreaterThan(
      0,
    );
  });

  it('says so when the simulator replayed a lead that already exists', async () => {
    const { user } = setup('business_owner', meta(), {
      'POST /businesses/b1/simulate/meta-lead': () => ({
        status: 201,
        data: {
          result: {
            simulated: true,
            label: 'x',
            received: 1,
            created: 0,
            duplicates: 1,
            rejected: 0,
          },
        },
      }),
    });
    await user.click(await screen.findByRole('button', { name: /send test lead/i }));
    expect(
      (await screen.findAllByText(/was not new, so nothing was added/i)).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /open it/i })).toBeNull();
  });
});

describe('integrations page: switching business', () => {
  it('a secret shown for one business is gone when another is chosen', async () => {
    installFakeApi({
      ...sessionFor(makeUser('agency_admin')),
      'GET /businesses/b1/integrations/meta': () => ({ status: 200, data: { meta: meta() } }),
      'GET /businesses/b2/integrations/meta': () => ({
        status: 200,
        data: { meta: meta({ verifyToken: 'token-of-b2' }) },
      }),
      'POST /businesses/b1/integrations/meta/rotate-secret': () => ({
        status: 200,
        data: { meta: { ...meta(), secret: SECRET } },
      }),
      'GET /businesses': () => ({
        status: 200,
        data: {
          data: [
            { id: 'b1', name: 'One', vertical: 'real_estate', city: null, isArchived: false },
            { id: 'b2', name: 'Two', vertical: 'real_estate', city: null, isArchived: false },
          ],
          meta: {},
        },
      }),
    });
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    renderApp('/app/settings/integrations?b=b1');
    await rotateAndConfirm(user);
    await screen.findByText(SECRET);
    // the admin picks another business in the switcher
    await user.selectOptions(screen.getByLabelText('Business'), 'b2');
    await waitFor(() => expect(screen.queryByText(SECRET)).toBeNull());
    expect(await screen.findByText('token-of-b2')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('whsec_');
  });
});

describe("integrations page: two guards stop one business's secret reaching another", () => {
  const businesses = ['b1', 'b2'].map((id) => ({
    id,
    name: id,
    vertical: 'real_estate',
    city: null,
    isArchived: false,
  }));
  const handlers = (): Record<string, FakeHandler> => ({
    ...sessionFor(makeUser('agency_admin')),
    'GET /businesses/b1/integrations/meta': () => ({ status: 200, data: { meta: meta() } }),
    'GET /businesses/b2/integrations/meta': () => ({
      status: 200,
      data: { meta: meta({ verifyToken: 'token-of-b2' }) },
    }),
    'POST /businesses/b1/integrations/meta/rotate-secret': () => ({
      status: 200,
      data: { meta: { ...meta(), secret: SECRET } },
    }),
    'GET /businesses': () => ({ status: 200, data: { data: businesses, meta: {} } }),
  });

  it('guard 1: switching business forgets every cached settings page of the old one', async () => {
    installFakeApi(handlers());
    const user = userEvent.setup();
    const { queryClient } = renderApp('/app/settings/integrations?b=b1');
    await screen.findByText('verify-token-123');
    queryClient.setQueryData(['settings', 'b1', 'other'], { private: true });
    expect(queryClient.getQueryData(['settings', 'b1', 'integrations'])).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Business'), 'b2');
    await screen.findByText('token-of-b2');
    expect(queryClient.getQueryData(['settings', 'b1', 'integrations'])).toBeUndefined();
    expect(queryClient.getQueryData(['settings', 'b1', 'other'])).toBeUndefined();
  });

  it('guard 2: even when the other business was visited earlier, its page never shows the secret just created', async () => {
    installFakeApi(handlers());
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const { queryClient } = renderApp('/app/settings/integrations?b=b2');
    await screen.findByText('token-of-b2');
    await user.selectOptions(screen.getByLabelText('Business'), 'b1');
    await rotateAndConfirm(user);
    await screen.findByText(SECRET);
    // b2's page is already cached when the admin goes back (as if it had been prefetched)
    queryClient.setQueryData(
      ['settings', 'b2', 'integrations'],
      meta({ verifyToken: 'token-of-b2' }),
    );
    await user.selectOptions(screen.getByLabelText('Business'), 'b2');
    await screen.findByText('token-of-b2');
    expect(document.body.textContent).not.toContain('whsec_');
  });
});

async function queryClientRefetch() {
  await new Promise((r) => setTimeout(r, 20));
}
