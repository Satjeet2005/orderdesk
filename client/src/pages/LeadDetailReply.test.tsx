import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { LeadDetail } from '../features/leads/types';
import type { GuardFlag, Reply } from '../features/replies/types';
import { installFakeApi } from '../test/fakeApi';
import { errorReply, makeDetail, makeUser, sessionFor } from '../test/leadFixtures';
import { renderApp } from '../test/renderApp';

const WA = 'https://wa.me/919876543210?text=Namaste';
let n = 0;
const reply = (over: Partial<Reply> = {}): Reply => {
  n += 1;
  const text = over.text ?? 'Namaste! Flats start at 55 lakh.';
  return {
    id: `r${n}`,
    leadId: 'x1',
    channel: 'whatsapp',
    language: 'hinglish',
    text,
    draftText: text,
    finalText: null,
    origin: 'ai',
    status: 'draft',
    openedAt: null,
    sentAt: null,
    createdBy: 'u1',
    sentBy: null,
    model: 'gemini-3.5-flash-lite',
    promptVersion: 'reply-v1',
    guardrailFlags: [],
    link: { url: WA, disabledReason: null },
    createdAt: new Date().toISOString(),
    ...over,
  };
};

function setup(
  opts: { detail?: Partial<LeadDetail>; replies?: Reply[]; onCreate?: () => Reply } = {},
) {
  const detail = makeDetail({ id: 'x1', ...opts.detail });
  let list = opts.replies ?? [];
  const posted: { url: string; body: Record<string, unknown> }[] = [];
  const api = installFakeApi({
    ...sessionFor(makeUser('business_staff')),
    'GET /config': () => ({ status: 200, data: { demoMode: false } }),
    'GET /businesses/b1/team': () => ({ status: 200, data: { data: [] } }),
    'GET /leads/x1': () => ({ status: 200, data: { lead: detail } }),
    'GET /leads/x1/replies': () => ({ status: 200, data: { replies: list } }),
    'POST /leads/x1/replies': (config) => {
      const body = JSON.parse(String(config.data));
      posted.push({ url: 'create', body });
      const r = opts.onCreate
        ? opts.onCreate()
        : reply({
            channel: body.channel,
            origin: body.text ? 'manual' : 'ai',
            text: body.text ?? 'Namaste! Flats start at 55 lakh.',
          });
      list = [r, ...list];
      return { status: 201, data: { reply: r } };
    },
  });
  const view = renderApp('/app/leads/x1');
  return {
    ...view,
    api,
    posted,
    user: userEvent.setup(),
    setList: (l: Reply[]) => (list = l),
    getList: () => list,
  };
}

const composer = async () => within(await screen.findByRole('group', { name: /^reply$/i }));

describe('reply composer', () => {
  it('drafts with an optional instruction, then shows an editable text, the language and the notes', async () => {
    const { user, posted } = setup({
      onCreate: () => reply({ guardrailFlags: ['url_removed'] as GuardFlag[] }),
    });
    const c = await composer();
    await user.type(
      await c.findByLabelText(/anything the draft should mention/i),
      'mention the free site visit',
    );
    await user.click(c.getByRole('button', { name: /draft a reply/i }));
    const box = await c.findByLabelText(/your whatsapp message/i);
    expect(box).toHaveValue('Namaste! Flats start at 55 lakh.');
    expect(posted[0]!.body).toEqual({
      channel: 'whatsapp',
      instruction: 'mention the free site visit',
    });
    expect(c.getByText(/language: hinglish/)).toBeInTheDocument();
    expect(c.getByText('A web link was removed from the draft.')).toBeInTheDocument();
    expect(c.getByText(/Drafted by AI/)).toBeInTheDocument();
  });

  it("can start from the person's own text (no model involved)", async () => {
    const { user, posted } = setup();
    const c = await composer();
    await user.type(await c.findByLabelText(/or write your own/i), 'Hello, can we talk tomorrow?');
    await user.click(c.getByRole('button', { name: /save as a draft/i }));
    expect(await c.findByLabelText(/your whatsapp message/i)).toHaveValue(
      'Hello, can we talk tomorrow?',
    );
    expect(posted[0]!.body).toEqual({ channel: 'whatsapp', text: 'Hello, can we talk tomorrow?' });
    expect(c.getByText(/Written by hand/)).toBeInTheDocument();
  });

  it("shows the server's message when drafting is refused (for example AI not enabled)", async () => {
    installFakeApi({
      ...sessionFor(makeUser('business_staff')),
      'GET /config': () => ({ status: 200, data: { demoMode: false } }),
      'GET /businesses/b1/team': () => ({ status: 200, data: { data: [] } }),
      'GET /leads/x1': () => ({ status: 200, data: { lead: makeDetail({ id: 'x1' }) } }),
      'GET /leads/x1/replies': () => ({ status: 200, data: { replies: [] } }),
      'POST /leads/x1/replies': () =>
        errorReply(409, 'AI_NOT_ENABLED', 'AI analysis is not enabled for this account'),
    });
    renderApp('/app/leads/x1');
    const user = userEvent.setup();
    const c = await composer();
    await user.click(await c.findByRole('button', { name: /draft a reply/i }));
    expect(await c.findByRole('alert')).toHaveTextContent('not enabled for this account');
  });
});

describe('reply composer: links, copy and "Mark as sent"', () => {
  const withDraft = (over: Partial<Reply> = {}, detail: Partial<LeadDetail> = {}) => {
    const r = reply(over);
    const ctx = setup({ replies: [r], detail });
    return { ...ctx, r };
  };

  it('Open in WhatsApp is a real link to the server-built URL, it calls the opened route, and "Mark as sent" is separate', async () => {
    const calls: string[] = [];
    const r = reply();
    const lead = makeDetail({ id: 'x1' });
    let current = r;
    installFakeApi({
      ...sessionFor(makeUser('business_staff')),
      'GET /config': () => ({ status: 200, data: { demoMode: false } }),
      'GET /businesses/b1/team': () => ({ status: 200, data: { data: [] } }),
      'GET /leads/x1': () => ({ status: 200, data: { lead: lead } }),
      'GET /leads/x1/replies': () => ({ status: 200, data: { replies: [current] } }),
      [`POST /replies/${r.id}/opened`]: () => {
        calls.push('opened');
        current = { ...current, openedAt: new Date().toISOString() };
        return { status: 200, data: { reply: current } };
      },
      [`POST /replies/${r.id}/mark-sent`]: () => {
        calls.push('sent');
        current = { ...current, status: 'sent', sentAt: new Date().toISOString() };
        return { status: 200, data: { reply: current } };
      },
    });
    renderApp('/app/leads/x1');
    const user = userEvent.setup();
    const c = await composer();
    const link = await c.findByRole('link', { name: /open in whatsapp/i });
    expect(link).toHaveAttribute('href', WA);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toMatch(/noopener/);
    link.addEventListener('click', (e) => e.preventDefault()); // jsdom cannot navigate
    await user.click(link);
    await waitFor(() => expect(calls).toEqual(['opened']));
    expect(await c.findByText(/cannot see whether you sent it/i)).toBeInTheDocument();
    await user.click(c.getByRole('button', { name: /mark as sent/i }));
    await waitFor(() => expect(calls).toEqual(['opened', 'sent']));
    expect(await c.findByText(/cannot confirm that it was delivered/i)).toBeInTheDocument();
    // the sent reply is history now: no text area to edit
    expect(c.queryByLabelText(/your whatsapp message/i)).toBeNull();
  });

  it('Copy says we cannot confirm delivery', async () => {
    const spy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const { user } = withDraft();
    const c = await composer();
    await user.click(await c.findByRole('button', { name: /^copy$/i }));
    expect(spy).toHaveBeenCalledWith('Namaste! Flats start at 55 lakh.');
    expect(await c.findAllByText(/cannot confirm/i)).not.toHaveLength(0);
  });

  it('a fictional demo number has no link and says why (even if the server sent one)', async () => {
    const { user } = withDraft(
      { link: { url: WA, disabledReason: null } }, // a wrong server answer must not enable it
      {
        contact: {
          name: 'Demo Asha',
          phone: '+910000012345',
          phoneRaw: null,
          email: null,
          isDemo: true,
        },
      },
    );
    const c = await composer();
    await c.findByLabelText(/your whatsapp message/i);
    expect(c.queryByRole('link', { name: /whatsapp/i })).toBeNull();
    expect(c.getByRole('button', { name: /open in whatsapp/i })).toBeDisabled();
    expect(c.getByText(/fictional demo number/i)).toBeInTheDocument();
    await user.click(c.getByRole('button', { name: /open in whatsapp/i }));
  });

  it('no phone or no email: the link is off and says so', async () => {
    withDraft({ link: { url: null, disabledReason: 'no_phone' } });
    const c = await composer();
    expect(
      await c.findByText(/no phone number, so there is no WhatsApp link/i),
    ).toBeInTheDocument();
    expect(c.getByRole('button', { name: /open in whatsapp/i })).toBeDisabled();
  });

  it('an email draft offers "Email" (mailto)', async () => {
    withDraft({
      channel: 'email',
      link: { url: 'mailto:a@b.example?body=Hi', disabledReason: null },
    });
    const c = await composer();
    expect(await c.findByRole('link', { name: /^email$/i })).toHaveAttribute(
      'href',
      'mailto:a@b.example?body=Hi',
    );
  });
});

describe('reply composer: flagged amounts need an explicit tick', () => {
  const flagged = (text = 'Flats start at ₹45 lakh, visit is free.') =>
    reply({ text, guardrailFlags: ['unverified_amount'] });

  it('the amount is highlighted, and the link and "Mark as sent" stay off until the box is ticked', async () => {
    setup({ replies: [flagged()] });
    const user = userEvent.setup();
    const c = await composer();
    expect(await c.findByText(/rupee amount we could not find/i)).toBeInTheDocument();
    const mark = c.getByText('₹45 lakh', { selector: 'mark' });
    expect(mark).toBeInTheDocument();
    expect(c.queryByRole('link', { name: /whatsapp/i })).toBeNull();
    expect(c.getByRole('button', { name: /open in whatsapp/i })).toBeDisabled();
    expect(c.getByRole('button', { name: /mark as sent/i })).toBeDisabled();
    expect(c.getByText(/tick the box above/i)).toBeInTheDocument();

    await user.click(c.getByRole('checkbox', { name: /i checked the amounts/i }));
    expect(c.getByRole('link', { name: /open in whatsapp/i })).toBeInTheDocument();
    expect(c.getByRole('button', { name: /mark as sent/i })).toBeEnabled();
    await user.click(c.getByRole('checkbox', { name: /i checked the amounts/i }));
    expect(c.getByRole('button', { name: /mark as sent/i })).toBeDisabled();
  });

  it('an unflagged draft needs no tick', async () => {
    setup({ replies: [reply({ guardrailFlags: [] })] });
    const c = await composer();
    expect(await c.findByRole('link', { name: /open in whatsapp/i })).toBeInTheDocument();
    expect(c.queryByRole('checkbox', { name: /i checked the amounts/i })).toBeNull();
    expect(c.getByRole('button', { name: /mark as sent/i })).toBeEnabled();
  });
});

describe('reply composer: cache', () => {
  it('replies are cached under the business, so a business switch or logout forgets them', async () => {
    const { queryClient } = setup({ replies: [reply()] });
    await composer();
    await waitFor(() =>
      expect(
        queryClient.getQueryCache().find({ queryKey: ['leads', 'b1', 'replies', 'x1'] }),
      ).toBeTruthy(),
    );
    const keys = queryClient
      .getQueryCache()
      .getAll()
      .map((q) => q.queryKey);
    expect(
      keys
        .filter((k) => String(k).includes('replies'))
        .every((k) => k[0] === 'leads' && k[1] === 'b1'),
    ).toBe(true);
  });
});

describe('reply composer: editing and history', () => {
  it('edits only while a draft; unsaved changes switch the link and "Mark as sent" off until saved', async () => {
    const r = reply();
    let current = r;
    installFakeApi({
      ...sessionFor(makeUser('business_staff')),
      'GET /config': () => ({ status: 200, data: { demoMode: false } }),
      'GET /businesses/b1/team': () => ({ status: 200, data: { data: [] } }),
      'GET /leads/x1': () => ({ status: 200, data: { lead: makeDetail({ id: 'x1' }) } }),
      'GET /leads/x1/replies': () => ({ status: 200, data: { replies: [current] } }),
      [`PATCH /replies/${r.id}`]: (config) => {
        const body = JSON.parse(String(config.data));
        current = { ...current, text: body.finalText, finalText: body.finalText };
        return { status: 200, data: { reply: current } };
      },
    });
    renderApp('/app/leads/x1');
    const user = userEvent.setup();
    const c = await composer();
    const box = await c.findByLabelText(/your whatsapp message/i);
    await user.clear(box);
    await user.type(box, 'Shorter text');
    expect(c.getByText(/save your changes first/i)).toBeInTheDocument();
    expect(c.getByRole('button', { name: /mark as sent/i })).toBeDisabled();
    expect(c.getByRole('button', { name: /open in whatsapp/i })).toBeDisabled();
    await user.click(c.getByRole('button', { name: /save changes/i }));
    expect(await c.findByText(/Changes saved/)).toBeInTheDocument();
    await waitFor(() =>
      expect(c.getByLabelText(/your whatsapp message/i)).toHaveValue('Shorter text'),
    );
    expect(c.queryByText(/save your changes first/i)).toBeNull();
    expect(c.getByRole('link', { name: /open in whatsapp/i })).toBeInTheDocument();
  });

  it('lists earlier replies with how they were made and what we do not know', async () => {
    setup({
      replies: [
        reply({
          status: 'sent',
          sentAt: '2026-12-17T10:00:00.000Z',
          text: 'Sent text',
          origin: 'manual',
        }),
        reply({ status: 'draft', openedAt: '2026-12-17T09:00:00.000Z', text: 'Opened draft text' }),
      ],
    });
    const c = await composer();
    expect(await c.findByText('Earlier replies')).toBeInTheDocument();
    const sent = c.getByText('Sent text').closest('li')!;
    expect(within(sent).getByText(/Written by hand/)).toBeInTheDocument();
    expect(within(sent).getByText(/cannot confirm that it was delivered/i)).toBeInTheDocument();
    expect(within(sent).queryByRole('textbox')).toBeNull();
    // the open draft is the one being edited
    expect(c.getByLabelText(/your whatsapp message/i)).toHaveValue('Opened draft text');
  });
});
