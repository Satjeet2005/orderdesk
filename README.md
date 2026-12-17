# Jawab

An AI lead inbox for local businesses and the agencies that run their marketing: every enquiry in one place, followed up fast, with a human deciding what is sent.

> **Status: written at the end of Sprint 2 (code complete, not deployed, evaluation not yet run).** Built: lead capture and inbox (Sprint 1) and, in Sprint 2, AI triage, drafted replies, live updates and a simulated Meta webhook. **Not built:** analytics, the agency view, reports and CSV import (Sprint 3), and the landing page and polish (Sprint 4). **Not done:** a deployment, the live evaluation run, and the manual QA script ([docs/manual-qa-sprint2.md](docs/manual-qa-sprint2.md)); the report on what is and is not verified is [docs/sprint2-acceptance.md](docs/sprint2-acceptance.md). Items marked **[PLACEHOLDER]** are not written or not verified, and no number appears here that was not measured.

## Live demo

**[PLACEHOLDER: live URL. Not deployed yet.]** To run it locally, see "Local setup" below; the click-by-click check is [docs/manual-qa-sprint2.md](docs/manual-qa-sprint2.md) and the 90-second walk-through is [docs/demo-script.md](docs/demo-script.md).

Demo logins (demo data only, shown on the login page). Password for all: `Demo@1234`.

| Login | Role | Sees |
| --- | --- | --- |
| `admin@jawab.demo` | Agency admin | All three demo businesses, with a business switcher |
| `owner@jawab.demo` | Business owner (Northstar Realty) | Its own business, form settings, can delete and reopen |
| `staff@jawab.demo` | Business staff (Northstar Realty) | Inbox, Today and Board of its own business only |
| `owner.brightsmile@jawab.demo`, `owner.summit@jawab.demo` | Owners of the other two businesses | Their own business only |

All businesses, people and phone numbers in the demo are fictional (`+91 00000 xxxxx`).

## Screenshots and video

**[PLACEHOLDER: screenshots, none taken]** · **[PLACEHOLDER: 90-second demo video, not recorded]**

## The problem

A local business (a property dealer, a dental clinic, a coaching institute) gets enquiries from a web form, calls and messages, and loses the ones nobody answers quickly. An agency running marketing for many such businesses has no single place to see which enquiries were answered, by whom, and how fast. **[PLACEHOLDER: a sentence or two of real-world evidence is not written; none is claimed here.]**

## Who it is for

- **Agency admin:** one agency, many businesses; switches between them; creates businesses and owner accounts (temporary password, changed on first login).
- **Business owner:** works the inbox, configures the enquiry form, can reopen a lost lead and delete a lead.
- **Business staff:** works leads (inbox, Today, board, notes, calls, assignment). Cannot configure the form, reopen lost leads or delete.

## The lead lifecycle

A lead enters from the hosted or embedded enquiry form, or is typed in by hand. It moves through a fixed pipeline, and the server decides which moves each role may make:

`new` → `contacted` → `qualified` → `visit` → `negotiation` → `won`, with `lost` available from every open stage (a lost reason is required; a won value is optional) and reopening (`lost` → `contacted`) for owners and admins only. `won` is final.

- **First response** is recorded once: when a call is logged or when the lead is first moved out of `new`.
- **Today** lists leads awaiting a first reply (oldest first, with their age), those waiting past a target (1 hour in the demo; see the engineering notes), and follow-ups that are due.
- **Spam** (honeypot filled, too fast, ...) is filed and hidden by default, never silently dropped.
- **Duplicates** (same phone, same business, within 30 days) are linked, never merged.
- Two people editing the same lead: the second save gets a conflict message ("This lead was updated by someone else") instead of overwriting.

## What is built (Sprints 0 to 2)

- Multi-tenant accounts (agency → businesses → leads), three roles, forced first-login password change.
- A hosted enquiry form (`/f/<key>`) and a one-line embed snippet (`embed.js`) for any website; consent text with a version; rate limits; a hidden honeypot field.
- Inbox with filters (status, source, assignee, awaiting reply, spam), search, "Load more" paging and shareable URLs.
- "Add lead" for an enquiry that arrived by phone, walk-in or WhatsApp: duplicate-linked, safe to retry.
- Lead detail: notes, call log, assignment, follow-ups, timeline, duplicate link, spam toggle.
- Today queue and a pipeline board (drag, or a "Move to..." menu that works everywhere).
- Form settings for owners: switch on/off, consent wording, copy-able embed snippet, key rotation with a confirm step.
- **Meta Lead Ads (simulated).** A webhook that mirrors Meta's shape (verification handshake, HMAC-SHA256 over the raw body, replay-safe by `leadgen_id`) and a "Send a test lead" button that goes through the very same verification. It is a simulation: no real Meta account or Graph API is involved, and it is labelled that way in the UI, the lead source (`meta_ads_sim`) and these docs.
- A deterministic, fictional demo data set of about 1,500 leads over 90 days across three businesses.
- **AI triage (Sprint 2).** Each new lead is queued as a job, read by the model, and stored with a language, intent, timeline, budget, locations, a summary and the visitor's own words behind each value. The score is computed by plain rules and its reasons are shown. When the AI is off, over its daily limit, or fails, the lead says "Not analysed yet" and why; it is never lost.
- **Drafted replies (Sprint 2).** "Draft a reply" writes a short message in the lead's language from the business's own details only. Links, phone numbers and e-mail addresses that are not the business's are removed; a rupee amount that is not in the business details is highlighted and must be ticked before the link works. "Open in WhatsApp" (or e-mail) only opens the app; "Mark as sent" is a person's statement and sets the first-response time once. Nothing is ever sent for you.
- **Live updates (Sprint 2).** The inbox shows a new or changed lead on a second device without a refresh over Socket.io. Events carry ids only; the page refetches over the normal API. A line under the header says **Live**, **Reconnecting…** or **Offline**.
- **Integrations (Sprint 2).** Owners create a webhook signing secret (shown once) and press "Send test lead".
- **An evaluation harness (Sprint 2).** `npm run eval` runs 62 committed cases (40 triage, 10 reply drafts, 12 hostile) against the real model. **It has not been run.**

## What AI does and does not do

**Triage and drafting are built; the evaluation has not been run.** A new lead is read by a Gemini model (`gemini-3.5-flash-lite`, called through the Interactions API, only from `server/src/services/ai/llmService.js`) that extracts the language, intent, timeline, locations and a summary. **Code, not the model, computes the score**, and a rupee budget is parsed by deterministic code from the message. Every claim the model makes must quote the lead's own words, and a claim whose quote is not in the message is dropped. This proves a claim is *in* the message, not that it is *true*: a lead who writes "urgent" earns the urgency points. The model sees the message as one sanitised data block (no name, phone or email), has no tools, stores nothing (`store: false`), and its output is validated strictly. AI extracts and drafts, code scores, **humans send**; nothing is ever sent automatically.

**Free-tier data use. Read this before connecting real leads.** On Google's free Gemini tier, the input you send may be used by Google to improve its products. Real client leads must therefore never reach the free tier. Until `GEMINI_TIER=paid` is set, AI runs only for the seeded demo agency and sandbox agencies, whose data is fictional; every other agency's leads are marked "AI not enabled".

The daily call limits (`AI_DAILY_CALLS_GLOBAL=250` and the per-agency numbers) are **guesses** until the real free-tier numbers are confirmed in AI Studio; calls are spaced at least 6 seconds apart, and the global counter follows Google's Pacific-time reset.

**[PLACEHOLDER: evaluation results.]** The 62 cases are in `server/eval/cases/` and were committed before any run; the runner and its scoring are tested with a mocked model; the output goes to [docs/eval-results.md](docs/eval-results.md), which today says "No live run yet". So **no accuracy, budget-match, language-match or injection-resistance figure exists**, and none is claimed here. One real smoke call (one triage, one draft, fictional data) succeeded on 2026-12-17; see the engineering notes.

How the evaluation is guarded: `npm run eval` prints the plan and refuses unless given `--yes`; it runs only on `gemini-3.5-flash-lite`; it checks the call budget first; it stops at the first HTTP 429 and writes the partial result labelled as partial; and it never retries beyond the one second attempt the triage and draft code already make. It uses fictional data only.

## Architecture and tenancy

- **Server:** Node 22, Express 4, Mongoose 9, Zod 4, pino. Layers: routes → thin controllers → services (business logic, always given the signed-in user) → models.
- **Client:** React 18, Vite, strict TypeScript, Tailwind 3, React Query 5, React Router 6, React Hook Form + Zod. The hosted form is a separate lazy chunk that uses plain `fetch`.
- **Tenancy:** every tenant query goes through one module (`server/src/services/tenancy.js`) that builds the scope from the user and resolves the business; role, agency and business come from the database on every request, not from the token. Cross-tenant access answers **404**, not 403, so existence is not revealed.
- **An isolation test suite** has an entry for every route (a walker fails if a route has none) and exercises cross-tenant, cross-role and wrong-business access.
- **State machine:** the lead pipeline is a table read by both the engine that enforces it and the code that tells the client which moves to show; moves carry an expected version and are applied atomically.
- **Client cache:** every lead-related query key includes the business id; the cache is cleared on business switch and on log in and out.

## Local setup

Requirements: Node 22 or later, a MongoDB database (Atlas or local).

```
# API
cd server
cp .env.example .env      # fill in MONGODB_URI and the two JWT secrets
npm install
npm run seed              # demo agency, 3 businesses, 5 users, about 1,500 leads
npm run dev               # http://localhost:4000

# Client (second terminal)
cd client
npm install
npm run dev               # http://localhost:5173, proxies /api to :4000
```

## Scripts

| Where | Command | What |
| --- | --- | --- |
| `server` | `npm run dev` / `npm start` | API with reload / API |
| `server` | `npm test` | Vitest + Supertest on an in-memory MongoDB |
| `server` | `npm run lint` | ESLint and Prettier check |
| `server` | `npm run seed` | Demo data (refuses to run in production; `--reset` needs `--yes`) |
| `server` | `npm run eval` | The live evaluation: **real Gemini calls**. Prints the plan and refuses without `--yes`; run only with the owner's approval |
| `server` | `npm run smoke:gemini -- --yes` | One real triage and one real draft on a made-up lead (at most 4 calls) |
| `server` | `META_SIM_SECRET=... node scripts/simulateMetaLead.js --url ... --business <id>` | Post one signed simulated Meta lead to a running API |
| `server` | `node scripts/explainQueries.js --leads 50000` | Measure query plans on a throwaway in-memory database (not a seed) |
| `client` | `npm run dev` / `build` / `preview` | Dev server / production build / serve the build |
| `client` | `npm test`, `lint`, `typecheck`, `build` | Vitest + Testing Library, ESLint + Prettier, `tsc --noEmit` on three programs (browser code, tests, build config), Vite |
| repo root | `bash scripts/verify-clean.sh` | Clones the committed HEAD into a temporary directory and runs install, lint, test, typecheck and build for both projects, exiting non-zero if any step fails. Use it before a push: a run in the working tree can pass on things a fresh checkout lacks |

## Testing

Server and client suites run with no network: the database is in memory, no external service is called, and AI calls are mocked (a test fails if anything but `llmService.js` imports the SDK). The suites include an end-to-end journey (public form, job, mocked triage, live event, draft, opened, marked sent, other tenants get 404), an isolation walker, a state-machine matrix, concurrency tests, privacy tests that scan responses and log output for submitted personal data, and index-plan guards. The current counts and the date they were run are in [docs/engineering-notes.md](docs/engineering-notes.md). CI (`.github/workflows/ci.yml`) has run on GitHub once: the server job passed on Node 22 and the client job failed at typecheck (test files used Node types a fresh install does not have). That is fixed and `scripts/verify-clean.sh` now catches this class locally, but **a green CI run after the fix has not been observed yet.**

## Security notes

- Passwords hashed with bcrypt (bcryptjs); short-lived access token in memory, refresh token in an `HttpOnly`, `Secure` cookie scoped to the auth path; no tokens in `localStorage`.
- Strict Zod validation on params, query, body and headers; a central error handler with one response shape.
- Personal data is kept out of logs, sockets and public responses (tested); query strings are not logged.
- The public form cannot be used to learn whether a form key ever existed (unknown, disabled and archived forms answer identically); the hosted form may be framed by any site, every other page may not (`frame-ancestors`); the embed snippet is built from a configured public URL, never from the request.
- Demo mode: demo accounts cannot change their password or be deactivated, and the public form shows a "Demo form" notice.
- Known weaker points are listed honestly in [docs/engineering-notes.md](docs/engineering-notes.md): in-memory rate limits, an anti-bot timing token that only stops instant bots, and dependency advisories that need a decision.

## Known limits

- **The live evaluation has not been run**, so there is no measured accuracy. The PRD's "about 2 seconds" for a lead to appear on a second device and "about 10 seconds" for triage are **not measured**; the manual QA script has the steps to measure them.
- **No timing number in this repository was measured on a deployed site.** The site is not deployed. The only measured figures in the docs (the PRD's targets are targets, not results) are query times and one model smoke call (engineering notes) and one server-side loopback figure (acceptance report). All were taken on one developer machine, are labelled as such where they appear, and say nothing about what a visitor would see. The live URL, screenshots and demo video are placeholders (top of this file and "Screenshots and video") until they exist.
- A known weakness of the timeline reader, found by checking it against the evaluation cases without any model: "Abhi sirf dekh raha hu, koi jaldi nahi" ("just looking, no hurry") is read as "within 2 weeks" because "abhi" (now) is read as urgent and the negation is in another clause. It would mislabel such a lead as urgent.
- The inbox row shows the score chip and a message preview; the PRD's one-line summary ("₹60 L max · Sector 70 · Flat · 2 BHK · Immediate") appears in the lead's analysis card, not in the row.
- Not deployed; header behaviour, proxy settings (`TRUST_PROXY_HOPS`) and the embed on a real WordPress page are **[PLACEHOLDER: not verified]**.
- Search is a substring scan inside one business: fine for thousands of leads per business, not for hundreds of thousands (measured numbers in the engineering notes).
- "Load more" paging is offset-based and can skip or repeat a lead if the list changes between requests.
- Rate limits are per process and reset on restart.
- Free-tier hosting sleeps; the first request after idle can be slow, and because the job worker runs inside the API process, AI jobs also wait until the host wakes. **[PLACEHOLDER: not measured.]**
- Live updates need `VITE_SOCKET_URL` pointing straight at the API (WebSockets do not pass the Vercel `/api` rewrite) and `CLIENT_ORIGIN` equal to the site's exact origin. Events carry only ids and the page refetches over the normal API. Not verified on a real proxy or host. **[PLACEHOLDER: not measured.]**
- Live highlighting covers inbox rows only (not the board or Today, which refetch quietly without marking anything).
- Re-run analysis and reply drafts spend the same daily AI budget as the public demo's triage (they may use the calls kept in reserve), so heavy use by signed-in people leaves less for visitors.
- Client and server have been tested separately (the client against a mock socket, the server against the real `socket.io-client`), but no automated test runs them together yet.
- Hindi and Punjabi interface and demo wording has not been reviewed by a native reader.
- Accessibility was built in (labels, focus handling, live regions, no colour-only status) but **has not been checked with a screen reader or Lighthouse**.

## What I cut and why

**[PLACEHOLDER: not written.]** Out of scope so far: analytics, the agency view, reports, CSV import and the landing page (Sprints 3 and 4). Meta Lead Ads is a simulation by design; there is no real Meta account, Graph API or app review.

## Deployment and checks

[docs/deploy.md](docs/deploy.md) · [docs/qa-checklist.md](docs/qa-checklist.md) · [docs/engineering-notes.md](docs/engineering-notes.md) · product spec [docs/PRD.md](docs/PRD.md).
