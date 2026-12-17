import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { LeadDetail } from '../features/leads/types';
import { installFakeApi } from '../test/fakeApi';
import { errorReply, makeDetail, makeUser, sessionFor } from '../test/leadFixtures';
import { renderApp } from '../test/renderApp';
import type { Role } from '../types/api';

const GEMINI = 'gemini-3.5-flash-lite';
const aiOf = (over: Partial<LeadDetail['ai']>): LeadDetail['ai'] => ({
  ...makeDetail().ai,
  model: GEMINI,
  ...over,
});

function setup(
  role: Role,
  detail: LeadDetail,
  { demoMode = false, rerun }: { demoMode?: boolean; rerun?: () => unknown } = {},
) {
  let current = detail;
  const api = installFakeApi({
    ...sessionFor(makeUser(role)),
    'GET /config': () => ({ status: 200, data: { demoMode } }),
    'GET /businesses/b1/team': () => ({ status: 200, data: { data: [] } }),
    [`GET /leads/${detail.id}`]: () => ({ status: 200, data: { lead: current } }),
    [`GET /leads/${detail.id}/replies`]: () => ({ status: 200, data: { replies: [] } }),
    [`POST /leads/${detail.id}/triage`]: () => {
      if (rerun) return rerun() as never;
      current = { ...current, ai: { ...current.ai, status: 'pending', error: null } };
      return { status: 202, data: { lead: current } };
    },
    'GET /businesses': () => ({ status: 200, data: { data: [], meta: {} } }),
  });
  const view = renderApp(`/app/leads/${detail.id}${role === 'agency_admin' ? '?b=b1' : ''}`);
  return { ...view, api, user: userEvent.setup() };
}

const card = async () =>
  within(await screen.findByRole('group', { name: /lead score and analysis/i }));

describe('AI card: every state', () => {
  it('pending says "Analysing…" and offers no re-run', async () => {
    setup(
      'business_owner',
      makeDetail({
        id: 'p1',
        ai: aiOf({ status: 'pending', score: null, urgency: null, summary: null, model: null }),
      }),
    );
    const c = await card();
    expect(c.getByRole('status')).toHaveTextContent('Analysing…');
    expect(c.queryByRole('button', { name: /re-run/i })).toBeNull();
  });

  it('done shows summary, score and band, the rules list, the facts with their words, and the language', async () => {
    setup(
      'business_owner',
      makeDetail({
        id: 'd1',
        language: 'hinglish',
        ai: aiOf({
          status: 'done',
          urgency: 'hot',
          score: 85,
          summary: 'Wants a 2BHK flat near Sector 70.',
          reasons: ['Lead wants to buy (+25)', 'Lead plans in 1 to 3 months (+20)'],
          extracted: {
            intent: 'buy',
            timeline: 'one_to_3_months',
            budgetMaxPaise: 6_000_000_00,
            locations: ['Sector 70'],
          },
          evidence: {
            intent: 'chahiye',
            timeline: 'agle mahine',
            budget: '60 lakh tak',
            location: 'Sector 70',
          },
          timelineSource: 'rules',
        }),
      }),
    );
    const c = await card();
    await c.findByText(/Wants a 2BHK flat/);
    expect(c.getByText(/Hot/)).toBeInTheDocument();
    expect(c.getByText(/85 out of 100/)).toBeInTheDocument();
    expect(c.getByText('Why this score (rules)')).toBeInTheDocument();
    expect(c.getByText('Lead plans in 1 to 3 months (+20)')).toBeInTheDocument();
    expect(c.getByText('Wants to buy')).toBeInTheDocument();
    expect(c.getByText('In 1 to 3 months')).toBeInTheDocument();
    expect(c.getByText(/read from their words by our rules/)).toBeInTheDocument();
    expect(c.getByText('agle mahine')).toBeInTheDocument();
    expect(c.getByText('Up to ₹60 lakh')).toBeInTheDocument();
    expect(c.getByText('Hinglish')).toBeInTheDocument();
    // the wording separates who does what
    expect(
      c.getByText(/Plain rules, not the AI, turn those facts into the score/),
    ).toBeInTheDocument();
  });

  it.each([
    ['budget', { status: 'failed', error: 'budget_exhausted' }, /AI limit has been reached/],
    ['failed', { status: 'failed', error: 'invalid_output' }, /could not be completed/],
    [
      'not configured',
      { status: 'skipped', error: 'not_configured' },
      /not switched on for this server/,
    ],
    ['not enabled', { status: 'skipped', error: 'ai_not_enabled' }, /not enabled for this account/],
    ['spam rule', { status: 'skipped', error: null, isSpam: true }, /spam rules caught/],
  ] as const)('%s: "Not analysed yet" with the reason', async (_n, over, text) => {
    setup(
      'business_owner',
      makeDetail({
        id: 'n1',
        ai: aiOf({ score: null, urgency: null, summary: null, model: null, ...over }),
      }),
    );
    const c = await card();
    expect(await c.findByText('Not analysed yet')).toBeInTheDocument();
    expect(c.getByText(text)).toBeInTheDocument();
    expect(c.getByRole('button', { name: /re-run analysis/i })).toBeInTheDocument();
  });

  it('Re-run is for owner and admin only: staff never see it, in any state', async () => {
    for (const status of [
      { status: 'failed', error: 'budget_exhausted' },
      { status: 'done', error: null },
    ] as const) {
      const { unmount } = setup(
        'business_staff',
        makeDetail({
          id: 's1',
          ai: aiOf({ ...status, score: status.status === 'done' ? 70 : null, summary: 'x' }),
        }),
      );
      const c = await card();
      await waitFor(() => expect(c.getByText(/Not analysed yet|Score:/)).toBeInTheDocument());
      expect(c.queryByRole('button', { name: /re-run/i })).toBeNull();
      unmount();
    }
  });

  it('admin and owner can re-run; the card then shows "Analysing…"', async () => {
    for (const role of ['agency_admin', 'business_owner'] as const) {
      const { api, user, unmount } = setup(
        role,
        makeDetail({
          id: 'r1',
          ai: aiOf({
            status: 'failed',
            error: 'budget_exhausted',
            score: null,
            summary: null,
            model: null,
          }),
        }),
      );
      const c = await card();
      await user.click(await c.findByRole('button', { name: /re-run analysis/i }));
      expect(await c.findByText('Analysing…')).toBeInTheDocument();
      expect(api.count('POST /leads/r1/triage')).toBe(1);
      unmount();
    }
  });

  it('a refused re-run shows the server message', async () => {
    const { user } = setup(
      'business_owner',
      makeDetail({
        id: 'r2',
        ai: aiOf({
          status: 'skipped',
          error: 'not_configured',
          score: null,
          summary: null,
          model: null,
        }),
      }),
      { rerun: () => errorReply(409, 'AI_NOT_CONFIGURED', 'AI analysis is not configured') },
    );
    const c = await card();
    await user.click(await c.findByRole('button', { name: /re-run analysis/i }));
    expect(await c.findByRole('alert')).toHaveTextContent('AI analysis is not configured');
  });
});

describe('AI card: honest labels', () => {
  it('seed data keeps "Auto-scored (rules)" and never says Gemini or AI, even in demo mode', async () => {
    setup(
      'business_owner',
      makeDetail({
        id: 'seed1',
        ai: { ...makeDetail().ai, model: 'seed', status: 'done', score: 80, urgency: 'hot' },
      }),
      { demoMode: true },
    );
    const c = await card();
    await c.findByText(/Auto-scored \(rules\)/);
    await waitFor(() => expect(document.body.textContent).not.toMatch(/gemini/i));
    expect(
      (await screen.findByRole('group', { name: /lead score and analysis/i })).textContent,
    ).not.toMatch(/\bAI\b|gemini/i);
    expect(c.queryByRole('button', { name: /re-run/i })).toBeNull();
  });

  it('DEMO_MODE footer appears on an analysed lead, only in demo mode', async () => {
    const analysed = () =>
      makeDetail({
        id: 'g1',
        ai: aiOf({ status: 'done', score: 70, urgency: 'hot', summary: 'Wants a flat.' }),
      });
    const demo = setup('business_owner', analysed(), { demoMode: true });
    const c1 = await card();
    expect(
      await c1.findByText(
        /Analysed by Google Gemini \(free tier\)\. Don’t enter real personal details\./,
      ),
    ).toBeInTheDocument();
    demo.unmount();

    setup('business_owner', analysed(), { demoMode: false });
    const c2 = await card();
    await c2.findByText(/Score:/);
    expect(document.body.textContent).not.toMatch(/gemini/i);
  });

  it('an old lead without evidence shows its facts without any quote', async () => {
    setup(
      'business_owner',
      makeDetail({
        id: 'o1',
        ai: aiOf({
          status: 'done',
          score: 60,
          urgency: 'warm',
          summary: 's',
          extracted: { intent: 'buy' },
          evidence: null,
        }),
      }),
    );
    const c = await card();
    await c.findByText('Wants to buy');
    expect(c.queryByText(/Their words/)).toBeNull();
  });
});
