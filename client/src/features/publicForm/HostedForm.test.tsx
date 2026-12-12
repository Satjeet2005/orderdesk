import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostedFormPage } from '../../pages/HostedFormPage';
import { RETRY_AFTER_REFRESH_MS } from './HostedForm';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}
type Reply = Response | Error;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const config = (over: Record<string, unknown> = {}, token = 'tok-1', demo = false) =>
  json(200, {
    business: { name: 'Northstar Realty', vertical: 'real_estate' },
    form: {
      askBudget: true,
      askTimeline: true,
      consentText: 'I agree that Northstar Realty may contact me about this enquiry.',
      consentVersion: 3,
      ...over,
    },
    renderToken: token,
    ...(demo && { demo: true }),
  });
const errorReply = (status: number, code: string, details?: unknown) =>
  json(status, { error: { code, message: 'x', details } });

// Replies are consumed in order, one per request; the requests are recorded.
let calls: Call[];
function stubFetch(replies: Reply[]) {
  calls = [];
  const queue = [...replies];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit = {}) => {
      calls.push({
        method: init.method ?? 'GET',
        url,
        headers: (init.headers ?? {}) as Record<string, string>,
        body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      });
      const next = queue.shift();
      if (!next) return Promise.reject(new Error('unexpected request'));
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    }),
  );
}
const posts = () => calls.filter((c) => c.method === 'POST');

function renderForm(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/f/abc123${search}`]}>
      <Routes>
        <Route path="/f/:formKey" element={<HostedFormPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function fillAndSend(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/your name/i), 'Asha Rao');
  await user.type(screen.getByLabelText(/phone number/i), '98765 43210');
  await user.type(screen.getByLabelText(/what are you looking for/i), 'A 2 BHK in Sector 70');
  await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button', { name: 'Send' }));
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const newUser = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

describe('hosted form: loading', () => {
  it('fetches the form by its key (no credentials) and shows the business and consent text', async () => {
    stubFetch([config()]);
    renderForm();
    expect(
      await screen.findByRole('heading', { name: 'Contact Northstar Realty' }),
    ).toBeInTheDocument();
    expect(calls[0]).toMatchObject({ method: 'GET', url: '/api/v1/public/forms/abc123' });
    expect(
      screen.getByLabelText(/I agree that Northstar Realty may contact me/),
    ).toBeInTheDocument();
  });

  it('in demo mode shows a visible note just above the submit button, linked to it', async () => {
    stubFetch([config({}, 'tok-1', true)]);
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent("Demo form. Please don't enter real personal details.");
    const button = screen.getByRole('button', { name: 'Send' });
    expect(button).toHaveAccessibleDescription(/Demo form/);
    expect(note.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.nextElementSibling).toBe(button);
  });

  it('outside demo mode there is no note', async () => {
    stubFetch([config()]);
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.queryByText(/Demo form/)).toBeNull();
  });

  it('shows budget and timeline only when the business asks for them', async () => {
    stubFetch([config({ askBudget: false, askTimeline: false })]);
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    expect(screen.queryByLabelText(/budget/i)).toBeNull();
    expect(screen.queryByLabelText(/when do you want/i)).toBeNull();
  });

  it('an unknown or disabled form shows a calm "not available" page', async () => {
    stubFetch([errorReply(404, 'NOT_FOUND')]);
    renderForm();
    expect(await screen.findByRole('heading', { name: /not available/i })).toBeInTheDocument();
  });

  it('a network failure offers a retry that works', async () => {
    stubFetch([new TypeError('Failed to fetch'), config()]);
    const user = newUser();
    renderForm();
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach the server/i);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: /Contact/ })).toBeInTheDocument();
  });
});

describe('hosted form: accessibility', () => {
  it('has a label for every field, required fields marked, and a hidden honeypot nobody can reach', async () => {
    stubFetch([config()]);
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    for (const name of [
      /your name/i,
      /phone number/i,
      /email/i,
      /what are you looking for/i,
      /budget/i,
      /when do you want/i,
    ]) {
      expect(screen.getByLabelText(name)).toBeInTheDocument();
    }
    expect(screen.getByLabelText(/your name/i)).toBeRequired();
    expect(screen.getByLabelText(/phone number/i)).toHaveAttribute('autocomplete', 'tel');

    const honeypot = document.querySelector<HTMLInputElement>('input[name="companyUrl"]')!;
    expect(honeypot.tabIndex).toBe(-1);
    expect(honeypot).toHaveAttribute('autocomplete', 'off');
    expect(honeypot.closest('[aria-hidden="true"]')).not.toBeNull();
    // not exposed to assistive technology: no textbox with that name in the accessibility tree
    expect(screen.queryByRole('textbox', { name: /company website/i })).toBeNull();
    // and not on screen
    expect(honeypot.closest<HTMLElement>('[aria-hidden="true"]')!.style.left).toBe('-10000px');
  });

  it('shows errors next to the fields, links them with aria-describedby and focuses the first one', async () => {
    stubFetch([config()]);
    const user = newUser();
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    await user.click(screen.getByRole('button', { name: 'Send' }));
    const name = screen.getByLabelText(/your name/i);
    expect(name).toHaveFocus();
    expect(name).toHaveAttribute('aria-invalid', 'true');
    const describedBy = name.getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)).toHaveTextContent(/enter your name/i);
    expect(screen.getByRole('alert')).toHaveTextContent(/fix the highlighted fields/i);
    expect(posts()).toHaveLength(0);
  });

  it('can be completed with the keyboard alone', async () => {
    stubFetch([config(), json(201, { ok: true })]);
    const user = newUser();
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    await user.tab();
    await user.keyboard('Asha Rao');
    await user.tab();
    await user.keyboard('9876543210');
    await user.tab(); // email
    await user.tab();
    await user.keyboard('A 2 BHK');
    await user.tab(); // budget
    await user.tab(); // timeline
    await user.tab(); // consent (the honeypot is skipped)
    expect(screen.getByRole('checkbox')).toHaveFocus();
    await user.keyboard(' ');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Send' })).toHaveFocus(); // not the honeypot
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Thank you' })).toHaveFocus();
  });
});

describe('hosted form: submitting', () => {
  it('sends the documented body and headers, then shows the thank-you state', async () => {
    stubFetch([config(), json(201, { ok: true })]);
    const user = newUser();
    renderForm(
      '?page=https%3A%2F%2Fshop.example%2Fcontact%3Fsecret%3D1&utm_source=google&utm_medium=cpc&utm_campaign=spring&ref=www.google.com&junk=%3Cb%3E',
    );
    await screen.findByRole('heading', { name: /Contact/ });
    await user.type(screen.getByLabelText(/budget/i), '60 lakh');
    await user.selectOptions(screen.getByLabelText(/when do you want/i), 'within_3_months');
    await fillAndSend(user);

    expect(await screen.findByRole('heading', { name: 'Thank you' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Thank you' })).toHaveFocus();
    expect(screen.queryByRole('textbox')).toBeNull(); // the form is gone

    const [post] = posts();
    expect(post!.url).toBe('/api/v1/public/forms/abc123/submissions');
    expect(post!.headers['Idempotency-Key']).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(post!.body).toEqual({
      contact: { name: 'Asha Rao', phone: '98765 43210' },
      message: 'A 2 BHK in Sector 70',
      budget: '60 lakh',
      timeline: 'within_3_months',
      consent: true,
      consentVersion: 3,
      renderToken: 'tok-1',
      attribution: {
        pageUrl: 'https://shop.example/contact',
        utmSource: 'google',
        utmMedium: 'cpc',
        utmCampaign: 'spring',
        referrerHost: 'www.google.com',
      },
    });
  });

  it('puts the honeypot in the body only when something filled it', async () => {
    stubFetch([config(), json(201, { ok: true })]);
    const user = newUser();
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    const honeypot = document.querySelector<HTMLInputElement>('input[name="companyUrl"]')!;
    await user.type(honeypot, 'http://bot.example');
    await fillAndSend(user);
    await screen.findByRole('heading', { name: 'Thank you' });
    expect(posts()[0]!.body).toMatchObject({ companyUrl: 'http://bot.example' });
  });

  it('disables the button while sending, so a double click sends once', async () => {
    let release: (r: Response) => void = () => {};
    stubFetch([config()]);
    const original = fetch as unknown as ReturnType<typeof vi.fn>;
    const user = newUser();
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    original.mockImplementationOnce(() => new Promise<Response>((resolve) => (release = resolve)));
    await fillAndSend(user);
    const button = screen.getByRole('button', { name: 'Sending…' });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(posts().length).toBe(0); // recorded by the stub only for queued replies; the pending one is the only call
    expect(original).toHaveBeenCalledTimes(2); // load + one submit
    await act(async () => release(json(201, { ok: true })));
    expect(await screen.findByRole('heading', { name: 'Thank you' })).toBeInTheDocument();
  });

  it('shows the server field errors on the fields and gives the next press a NEW key', async () => {
    stubFetch([
      config(),
      errorReply(400, 'VALIDATION_ERROR', [
        { path: 'body.contact.phone', message: 'Enter a valid phone number' },
      ]),
      json(201, { ok: true }),
    ]);
    const user = newUser();
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    await fillAndSend(user);
    const phone = await screen.findByLabelText(/phone number/i);
    await waitFor(() => expect(phone).toHaveAttribute('aria-invalid', 'true'));
    expect(phone).toHaveFocus();
    expect(document.getElementById(phone.getAttribute('aria-describedby')!)).toHaveTextContent(
      'Enter a valid phone number',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('heading', { name: 'Thank you' });
    const [first, second] = posts();
    expect(second!.headers['Idempotency-Key']).not.toBe(first!.headers['Idempotency-Key']);
  });
});

describe('hosted form: failures', () => {
  it('429 says to wait, and keeps what the person typed', async () => {
    stubFetch([config(), errorReply(429, 'RATE_LIMITED')]);
    const user = newUser();
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    await fillAndSend(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many messages/i);
    expect(screen.getByLabelText(/your name/i)).toHaveValue('Asha Rao');
  });

  it('a network error keeps the answers and the SAME key on the retry', async () => {
    stubFetch([config(), new TypeError('Failed to fetch'), json(201, { ok: true })]);
    const user = newUser();
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    await fillAndSend(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(/check your internet connection/i);
    expect(screen.getByLabelText(/your name/i)).toHaveValue('Asha Rao');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('heading', { name: 'Thank you' });
    const [a, b] = posts();
    expect(b!.headers['Idempotency-Key']).toBe(a!.headers['Idempotency-Key']);
  });

  it('a server error asks to try again later', async () => {
    stubFetch([config(), json(500, { error: { code: 'INTERNAL', message: 'x' } })]);
    const user = newUser();
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    await fillAndSend(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(/went wrong on our side/i);
  });
});

describe('hosted form: expired render token', () => {
  it('refetches the form and retries ONCE with the same key, waiting out the too-fast window', async () => {
    stubFetch([
      config({}, 'old-token'),
      errorReply(400, 'FORM_EXPIRED'),
      config({}, 'new-token'),
      json(201, { ok: true }),
    ]);
    const user = newUser();
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    await fillAndSend(user);
    await waitFor(() => expect(calls).toHaveLength(3)); // load, submit, refetch
    expect(screen.getByRole('status', { name: '' })).toBeInTheDocument();
    expect(posts()).toHaveLength(1); // not retried yet: the new token must age past 3 s first
    await act(() => vi.advanceTimersByTimeAsync(RETRY_AFTER_REFRESH_MS + 50));
    expect(await screen.findByRole('heading', { name: 'Thank you' })).toBeInTheDocument();

    expect(RETRY_AFTER_REFRESH_MS).toBeGreaterThan(3000);
    const [first, second] = posts();
    expect(first!.body).toMatchObject({ renderToken: 'old-token' });
    expect(second!.body).toMatchObject({ renderToken: 'new-token', consentVersion: 3 });
    expect(second!.headers['Idempotency-Key']).toBe(first!.headers['Idempotency-Key']);
  });

  it('gives up after one retry and asks to reload', async () => {
    stubFetch([
      config(),
      errorReply(400, 'FORM_EXPIRED'),
      config({}, 'new'),
      errorReply(400, 'FORM_EXPIRED'),
    ]);
    const user = newUser();
    renderForm();
    await screen.findByRole('heading', { name: /Contact/ });
    await fillAndSend(user);
    await waitFor(() => expect(calls).toHaveLength(3));
    await act(() => vi.advanceTimersByTimeAsync(RETRY_AFTER_REFRESH_MS + 50));
    expect(await screen.findByRole('alert')).toHaveTextContent(/timed out/i);
    expect(posts()).toHaveLength(2); // never a third
  });
});
