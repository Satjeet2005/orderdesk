import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { FormSettings } from '../features/forms/api';
import { installFakeApi, type FakeHandler } from '../test/fakeApi';
import { errorReply, makeUser, sessionFor } from '../test/leadFixtures';
import { renderApp } from '../test/renderApp';
import type { Role } from '../types/api';

const settings = (over: Partial<FormSettings> = {}): FormSettings => ({
  isEnabled: true,
  askBudget: true,
  askTimeline: false,
  consentText: null,
  effectiveConsentText: 'I agree that Northstar may contact me.',
  consentVersion: 3,
  publicKey: 'KEYONE',
  hostedUrl: 'https://app.example/f/KEYONE',
  scriptUrl: 'https://app.example/embed.js',
  snippet: '<script src="https://app.example/embed.js" data-form="KEYONE" async></script>',
  ...over,
});

let sent: { method: string; body: Record<string, unknown> }[];
let current: FormSettings;
function setup(role: Role = 'business_owner', extra: Record<string, FakeHandler> = {}) {
  sent = [];
  current = settings();
  installFakeApi({
    ...sessionFor(makeUser(role)),
    'GET /businesses/b1/form': () => ({ status: 200, data: { form: current } }),
    'PATCH /businesses/b1/form': (config) => {
      const body = JSON.parse(String(config.data));
      sent.push({ method: 'PATCH', body });
      const changed = (body.consentText ?? null) !== current.consentText;
      current = {
        ...current,
        ...body,
        consentVersion: current.consentVersion + (changed ? 1 : 0),
      };
      return { status: 200, data: { form: current } };
    },
    'POST /businesses/b1/form/rotate-key': (config) => {
      sent.push({ method: 'POST', body: JSON.parse(String(config.data)) });
      current = settings({
        publicKey: 'KEYTWO',
        hostedUrl: 'https://app.example/f/KEYTWO',
        snippet: '<script src="https://app.example/embed.js" data-form="KEYTWO" async></script>',
      });
      return { status: 200, data: { form: current } };
    },
    'GET /businesses': () => ({ status: 200, data: { data: [], meta: {} } }),
    ...extra,
  });
  const user = userEvent.setup();
  vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  return { ...renderApp('/app/settings/form'), user };
}

describe('form settings page', () => {
  it('staff cannot open it', async () => {
    setup('business_staff');
    expect(
      await screen.findByRole('heading', { name: /not allowed|forbidden|access/i }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Consent wording/)).toBeNull();
  });

  it('shows the toggles, the consent version, the snippet and the hosted link', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Form settings' })).toBeInTheDocument();
    expect(await screen.findByLabelText(/Form is switched on/)).toBeChecked();
    expect(screen.getByLabelText('Ask for a budget')).toBeChecked();
    expect(screen.getByLabelText('Ask when they want to start')).not.toBeChecked();
    expect(screen.getByText('3')).toBeInTheDocument(); // the version
    expect(screen.getByLabelText('Embed snippet')).toHaveTextContent('data-form="KEYONE"');
    expect(screen.getByRole('link', { name: 'Open the hosted form' })).toHaveAttribute(
      'href',
      'https://app.example/f/KEYONE',
    );
    expect(screen.getByRole('link', { name: 'Open the hosted form' })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    );
  });

  it('saves toggles without a version change message', async () => {
    const { user } = setup();
    await user.click(await screen.findByLabelText('Ask when they want to start'));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() =>
      expect(sent[0]!.body).toEqual({
        isEnabled: true,
        askBudget: true,
        askTimeline: true,
        consentText: null,
      }),
    );
    expect(await screen.findAllByText('Saved.')).not.toHaveLength(0);
  });

  it('warns that a changed consent text bumps the version, and reports the new version after saving', async () => {
    const { user } = setup();
    const box = await screen.findByLabelText(/Consent wording/);
    expect(screen.queryByText(/saving will make it version/)).toBeNull();
    await user.type(box, 'I agree to be contacted about my enquiry.');
    expect(
      screen.getByText('You changed the wording: saving will make it version 4.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() =>
      expect(sent[0]!.body.consentText).toBe('I agree to be contacted about my enquiry.'),
    );
    expect(
      (await screen.findAllByText('Saved. The consent wording is now version 4.')).length,
    ).toBeGreaterThan(0);
  });

  it('rejects a consent text that is too short before sending anything', async () => {
    const { user } = setup();
    await user.type(await screen.findByLabelText(/Consent wording/), 'short');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/between 10 and 400/);
    expect(sent).toHaveLength(0);
  });

  it('copy buttons put the snippet and the link on the clipboard and announce it', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Copy snippet' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(current.snippet);
    expect((await screen.findAllByText('Snippet copied.')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('https://app.example/f/KEYONE');
  });

  it('copy falls back to selecting the text when the clipboard is unavailable', async () => {
    const { user } = setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    await user.click(await screen.findByRole('button', { name: 'Copy snippet' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/press Ctrl\+C/);
  });
});

describe('form settings: replacing the key', () => {
  it('warns that embeds stop working, needs an explicit tick, and sends confirmRotate: true', async () => {
    const { user } = setup();
    const opener = await screen.findByRole('button', { name: 'Replace form key…' });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Replace the form key?' });
    expect(dialog).toHaveTextContent(/Existing embedded snippets and links will stop working/);
    const confirm = within(dialog).getByRole('button', { name: 'Replace key' });
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    expect(sent).toHaveLength(0);
    await user.click(within(dialog).getByRole('checkbox', { name: /I understand/ }));
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await waitFor(() => expect(sent[0]).toEqual({ method: 'POST', body: { confirmRotate: true } }));
  });

  it('shows the NEW snippet afterwards, with a notice that the old one has stopped', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Replace form key…' }));
    await user.click(await screen.findByRole('checkbox', { name: /I understand/ }));
    await user.click(screen.getByRole('button', { name: 'Replace key' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Embed snippet')).toHaveTextContent('data-form="KEYTWO"'),
    );
    expect(screen.getByText(/Anything using the old one has stopped working/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the hosted form' })).toHaveAttribute(
      'href',
      'https://app.example/f/KEYTWO',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cancel changes nothing and returns focus to the button', async () => {
    const { user } = setup();
    const opener = await screen.findByRole('button', { name: 'Replace form key…' });
    await user.click(opener);
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(sent).toHaveLength(0);
    expect(opener).toHaveFocus();
  });

  it('a failed rotation shows the server message and keeps the old snippet on screen', async () => {
    const { user } = setup('business_owner', {
      'POST /businesses/b1/form/rotate-key': () =>
        errorReply(409, 'CONFLICT', 'The form key was changed by someone else.'),
    });
    await user.click(await screen.findByRole('button', { name: 'Replace form key…' }));
    await user.click(await screen.findByRole('checkbox', { name: /I understand/ }));
    await user.click(screen.getByRole('button', { name: 'Replace key' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The form key was changed by someone else.',
    );
    expect(screen.getByLabelText('Embed snippet')).toHaveTextContent('data-form="KEYONE"');
  });
});
