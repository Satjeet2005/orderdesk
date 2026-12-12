# Sprint 1 acceptance report

Run 2026-12-12 at the commit that adds this file (see `git log`). Each criterion is PRD Section 18, Sprint 1. "Met" means an automated test I ran passes **and** nothing about the criterion needs a browser, phone or deployed site; otherwise it is "Partly" and says what remains. No criterion is marked on the strength of "should work".

Suites at this commit: server 30 files / 999 tests, client 29 files / 282 tests, all passing; both `npm run lint` clean; client `typecheck` and `build` clean.

| # | Criterion | Verdict | Evidence |
| --- | --- | --- | --- |
| 1 | Submitting the embedded form on `docs/embed-test.html` creates exactly one lead even with double submit or replay; UTM params from the parent page are stored | **Partly** | Server `publicForms.test.js`: "a replay with the same key returns 200 { ok: true } and creates nothing", "5 parallel submissions with the same key create exactly ONE lead (one 201, four 200)", "creates a lead" (stores attribution). Client `HostedForm.test.tsx`: "disables the button while sending, so a double click sends once", "a network error keeps the answers and the SAME key on the retry". `embedScript.test.ts`: "passes the page address (without query) and UTM values, and nothing else from the URL". `sprint1Flow.test.js` replays a submission. **Not done: the real two-port browser run of `docs/embed-test.html`** (manual, in the QA checklist). |
| 2 | The form rejects missing consent, honeypot and too-fast submissions; rate limit verified by a test | **Met, with an interpretation** | Missing, `false` and non-boolean consent: 400, nothing stored (`publicForms.test.js`, "consent %s is rejected (400) and nothing is stored"). Honeypot and too-fast are **accepted with 201 and stored as spam** (`spamReason` `honeypot` / `too_fast`), so a bot learns nothing and a real person who was fast is not lost: "a filled honeypot is accepted (201, so the bot learns nothing) but stored as spam", "a submission faster than 3 seconds is accepted but stored as spam". Rate limit: "per IP: the submission after the limit is 429 RATE_LIMITED", "per form: one form hitting its daily cap does not block another form". **Decision for you if you want literal rejection of honeypot/too-fast (400), say so; the spam inbox filter would then have nothing to show for them.** |
| 3 | A staff user moves a lead through the pipeline; invalid moves are rejected; a stale version gets 409 and the UI shows the conflict toast | **Met (message, not a toast widget); two-browser check manual** | `leadPipeline.test.js`: "a staff user walks a lead new -> contacted -> qualified -> visit -> won; history records who and when", the 7 x 7 x 3 matrix (invalid moves are 409 INVALID_TRANSITION), "a stale version is 409 CONFLICT carrying the CURRENT lead". Client: `LeadDetailPage.test.tsx` "lead detail: someone else changed it first (409)" shows "This lead was updated by someone else."; `BoardPage.test.tsx` 409 puts the card back and explains; `TodayPage.test.tsx` 409. The UI shows an inline alert plus a live-region message, not a transient toast. The real two-browser conflict is in the QA checklist, not run. |
| 4 | Logging a call on a new lead sets `firstResponseAt` exactly once | **Met** | `leads.test.js` "adds a note and a call; only a call sets firstResponseAt, and only once"; `leadPipeline.test.js` "a move out of new RACING a call log sets firstResponseAt exactly once (12 rounds)" and the other race and order tests; `sprint1Flow.test.js` step 5 (shown failing when the update overwrites instead of keeping the first value). One non-atomic path remains for the move-out-of-new route (documented in the engineering notes; failure direction is safe). |
| 5 | Full lead state-machine matrix passes; isolation suite covers all new routes | **Met** | `leadPipeline.test.js` "the lead pipeline: full 7 x 7 x 3 matrix" passes (every cell, per role). `isolation.test.js` "EVERY route has an isolation entry, and no entry is stale" passes; it fails when an entry is removed (shown for `GET /businesses/:id/team` in slice 8's check and for the form routes in slice 5's). All three form-settings routes, team, Today and the lead routes have entries. |
| 6 | Deployed: demo login works on a phone; the hosted form link works on a phone; owner verifies the embed on a local WordPress | **Not met** | Nothing is deployed. Everything here is manual and in `docs/qa-checklist.md` and `docs/deploy.md` section 5. |

## The end-to-end journey

`server/tests/sprint1Flow.test.js` ("form submission -> inbox -> staff moves it -> firstResponseAt once -> other tenants get 404"), HTTP only: owner reads the form key (staff get 403), a visitor submits the public form, the browser replays it (one lead), the lead is in the staff inbox (`awaiting=true`) and on Today with UTM stored, staff moves it to `contacted` (first response set), a call and a later move leave it unchanged, a stale second tab gets 409 and nothing changes, and another business's owner, another agency's owner and another agency's admin get a 404 identical to a missing lead for read and write. Shown failing under two mutations: first response overwritten on a call, and the lead lookup ignoring the tenant filter. One caveat: the submission carries a token legitimately issued 10 s earlier (`issueRenderToken` with an older time) because the test cannot wait 3 s without a clock mock.

## Sprint 1 "Build" items that are missing or partial

These are not acceptance criteria, but the PRD lists them as Sprint 1 build:

- **Manual lead creation has an API (`POST /businesses/:id/leads`, tested) but no screen.** Missing in the client.
- **"AI not enabled yet" is not shown on lead detail.** Seeded leads show "Auto-scored (rules)" instead; the note itself is missing.
- **Polling refresh:** Today refreshes every 60 s and on tab focus; the inbox and board refetch only on tab focus after 30 s of staleness, not on a timer.
- **Form settings "preview":** an "Open the hosted form" link, not an inline preview.
- **First deploy:** not done (criterion 6).

Decision for you: build the manual-lead screen, the AI note and an inbox poll before Sprint 2, or move them?

## Not verified

Real browser, any real phone or touch screen, screen reader, Lighthouse, deployed response headers, GitHub CI (a workflow exists and has never been seen running), Atlas, `TRUST_PROXY_HOPS` values, Hindi and Punjabi wording, clipboard behaviour in real browsers, 360 px layout (checked by class names only), the cross-origin embed in a real browser, and real-network latency (all timings in the engineering notes are from one developer machine with an in-memory database).
