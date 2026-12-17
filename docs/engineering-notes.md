# Engineering notes

Work in progress. Honest notes: where the build deviates from the PRD, what is known to be limited, and what was measured. Numbers are dated and come from commands in this repository; anything not measured says so.

## Atomicity: what is one write, and what is not

MongoDB makes a single-document update atomic. Where a rule must hold under concurrency, it is part of one update's filter or pipeline.

| Rule | How it is enforced |
| --- | --- |
| Notes and calls capped at 200 | Update filter `notes.199: { $exists: false }`. Of any number of racing appends, the 201st matches nothing. |
| `firstResponseAt` set once by a **call log** | One pipeline `updateOne` that appends the call and sets `firstResponseAt: { $ifNull: ['$firstResponseAt', at] }`. No window between the two. |
| Lead status moves | `findOneAndUpdate` filtered on the status and version that were read, up to 3 attempts (`services/stateMachine.js`). |
| Public form replays | Unique partial index on `(businessId, source, externalId)`; the duplicate-key error returns the existing lead. |

### Remaining non-atomic path

- **`firstResponseAt` after a status move out of `new`.** The move is written first (atomic, with its history entry), then `markFirstResponse` sets `firstResponseAt` with an `updateOne` filtered on `firstResponseAt: null` (`afterMove` in `services/leadPipeline.js`). Both writes are individually atomic and the second can never overwrite an existing value, but a crash or database error **between** them leaves a lead that moved on without a first-response time. The failure direction is safe: the lead would count as "awaiting reply" in speed-to-lead until a call is logged. It is not repaired automatically. If it ever matters, the options are a repair sweep (`status != new`, `firstResponseAt: null`, first history entry out of `new` not to `lost`) or extending the state machine to accept an update pipeline for the move itself.
- **Counters and limits in memory.** The public-form rate limiters are per process and reset on restart (PRD decision D17).

## Deviations from the PRD and known limits (Sprint 1)

1. **The public form uses plain `fetch`, not axios and React Query.** The hosted form (`/f/:key`) is a separate lazy chunk with no login, no refresh-token interceptor and no cache; pulling in the authenticated stack would grow the page that third-party sites embed. The cost: error handling is written twice (public form and authenticated app).
2. **"Load more" is page-based, not cursor-based.** The inbox and each board column ask for `page` and `limit` and the client appends, removing duplicates by id. Risk: if a lead moves out of the list between two requests (another user moves or deletes it), later pages shift up and **one lead can be skipped** until the next refresh; when new leads arrive at the top, the same lead can repeat (the client drops the repeat). A cursor on `(createdAt, _id)` would fix both; it was not built.
3. **Rate limiters are in memory.** Per-IP (default 20 an hour, `PUBLIC_FORM_RATE_PER_HOUR`) and per-form (500 a day) counters, and the auth limiters, live in one process and reset on restart. With two API instances the effective limit doubles. Fine for one free-tier instance (PRD D17).
4. **The anti-bot render token only stops instant bots.** The server signs the time a form was fetched and measures the gap (minimum 3 s, maximum 12 h). A bot that fetches the form, waits 3 seconds and posts passes this check; only the honeypot, consent, validation and the rate limits stand in its way. A too-fast submission is not rejected: it is filed as spam (`too_fast`) so a real person who was fast is not lost.
5. **The first-response target is a demo default.** The PRD defines the Today queue but sets no target. The client treats a new lead with no first reply after **1 hour** as "past the target" (`client/src/features/leads/todayRules.ts`). It is a constant, not a business setting. "Snooze to tomorrow 10:00" uses the browser's local time zone.
6. **Seeded data is labelled, not AI.** All 1,500 demo leads carry `ai.model: 'seed'`; the score is a documented rule score and the UI says "Auto-scored (rules)". Nothing in Sprint 1 calls a model.
7. **One non-atomic path remains** (first response after a status move, below).
8. **`TRUST_PROXY_HOPS` values in `docs/deploy.md` are guesses** (`1` direct to Render, `2` behind the Vercel rewrite) until checked on a deployed site with the curl test in that file. Not yet verified.
9. **Drag and drop on the board is a [STRETCH] item** in the PRD, built because the owner asked. It is HTML5 drag, which does not work on touch screens; there the same moves are available through each card's "Move to..." menu, which is the accessible path on every device.
10. **Today shows at most 100 leads per list** and says so when there are more; the totals are exact counts.
11. **Dependencies and advisories** (`npm audit`, re-run 2026-12-17). Server: upgraded to Mongoose 9 (9.13.6, driver `mongodb` 7.9.1) in its own commit; `npm audit` reports 0 vulnerabilities. The upgrade needed two code changes: the call-log pipeline write passes `{ updatePipeline: true }` (Mongoose 9 refuses update pipelines by default) and `new: true` became `returnDocument: 'after'`. Mongoose 9 needs Node >= 20.19; the Node 22 commit then raised server and client `engines` to `>=22` (the Gemini SDK needs it). `mongodb-memory-server` 12 ships its own driver (7.10.0) and is only used by tests. Not verified: a real Atlas cluster (tests and the explain script run on in-memory MongoDB only). Client: **known accepted advisory set**, no upgrade until React Router 7 (planned after Sprint 2 and before the app is shown to anyone): GHSA-wrjc-x8rr-h8h6 (open redirect via backslash in `<Link>`/`useNavigate`), GHSA-7m2v-44vx-v55w (tab character in `redirect()`) and GHSA-337j-9hxr-rhxg (`deserializeErrors()` in SSR hydration) are not reachable here: the app has no SSR and no data router, and `getSafeRedirect` rejects backslashes, control characters and `//` before any navigation. GHSA-x8j4-g9rr-8j87 (ReDoS in `matchPath`/`matchRoutes` trailing-slash handling) is reachable in principle but the attacker can only slow their own tab; I could not tell whether our route patterns trigger it. All four are fixed only in react-router 7.18.x (a major upgrade).
12. **The nightly demo reset (Sprint 4) must also delete leads created through the public form** (PRD Sprint 4 note), or visitors' submissions would persist.

## Test counts

Last run 2026-12-17: server 37 files, 1,215 tests; client 30 files, 307 tests; all passing; lint, typecheck and build clean. Re-run `npm test` in `server/` and `client/` for the current numbers.

## Lead indexes and query plans

`server/scripts/explainQueries.js` starts its own throwaway in-memory MongoDB, generates fictional leads with the demo generator and runs `explain('executionStats')` for the queries the app really issues (captured from `listLeads` and `todayQueue` through Mongoose's debug hook, not copied). It is a measurement tool, not a seed: `node scripts/explainQueries.js --leads 50000` (about 40 seconds). It never touches another database.

The worst-case tenant in the generated data holds 60% of the leads (30,000 of 50,000; 900 of 1,500). Measured 2026-12-12 on one developer machine, MongoDB from `mongodb-memory-server` (an in-memory database, not a deployed one, so the times show relative cost, not what a visitor would wait):

| Query (largest tenant) | Before: docs examined / returned, time | After: docs examined / returned, time |
| --- | --- | --- |
| Inbox, default (hot first, spam hidden) | 30,000 / 20, 82 ms | 20 / 20, 0 ms |
| Inbox, newest first | 30,000 / 20, 58 ms | 22 / 20, 0 ms |
| Inbox, oldest awaiting | 30,000 / 20, 62 ms | 35 / 20, 0 ms |
| Inbox, one status | 1,955 / 20, 16 ms | 22 / 20, 0 ms |
| `awaiting=true` | 2,475 / 20, 17 ms | 22 / 20, 0 ms |
| Board column "contacted", page 1 of 10 | 9,248 / 10, 29 ms | 10 / 10, 0 ms |
| Today: awaiting first reply (100) | 2,475 / 100, 18 ms | 340 / 100, 4 ms |
| Today: follow-ups due (100) | 2,788 / 100, 18 ms | 100 / 100, 1 ms |
| Intake duplicate lookup | 1 / 1, 0 ms | unchanged |

**Finding and fix.** No query did a collection scan, but every list ended in `SORT > FETCH > IXSCAN`: the sorts end in `_id` (a stable order for paging) and no index did, so MongoDB read the whole tenant and sorted it in memory. The fix is the smallest one: five existing Lead indexes gained the `_id` tie-breaker (no new index, same count). After it, every list query is `LIMIT > FETCH > IXSCAN` and no plan in the run has an in-memory sort (29 before, 0 after, out of 59 explained queries). `tests/leadIndexPlans.test.js` fails if a sort-serving index loses its `_id` (shown by mutation). The index list is in PRD 7.4.

**Remaining costs, accepted and measured (50,000 leads, tenant of 30,000):**

- **Counts are O(matching documents).** Every list also runs `countDocuments` for the total; it examines each matching lead (default list: 30,000 examined, 34 ms; one status: 1,948 to 9,420 examined, 3 to 11 ms). At the seed's size (900 in the largest tenant) the worst query in the whole run took 12 ms. If tenants grow far beyond this, the total should become approximate or cached.
- **Search is a bounded per-business scan, by design.** Name, email and message use an escaped case-insensitive regex, which no index can serve. Page 1 of a search that matches: 172 to 718 docs examined, 3 to 8 ms. A search with **no match** scans the whole tenant: 30,000 docs, 60 ms for the page and **110 to 251 ms** for the count. At 1,500 leads: 9 to 12 ms. Acceptable for local businesses; not for hundreds of thousands of leads per business.
- **The no-match search count once chose the agency-wide index** (`agencyId_1_createdAt_-1`, 50,000 docs examined instead of the business's 30,000), because the planner treats the plans as tied. A `hint` would fix it but fails hard if the index is missing, so it was left out. Cost: an agency with many businesses scans its other businesses' leads for a no-match search count.
- **Rare filters** (`duplicate=true`, `spam=only`) examine 518 to 590 docs to return 20 (ratio 26 to 30, 4 to 5 ms): the matching leads are rare and scattered. Their counts examine the whole tenant (33 to 60 ms).
- **A deep page walks its skip**: page 20 at 25 per page examines 516 documents (7 ms). Another reason to move to a cursor later.

## Search

Inbox search is an escaped substring match inside one business and cannot use an index. Numbers above.

## Job queue and AI budget (Sprint 2, slice 2)

**Why MongoDB and not Redis/BullMQ.** The app already needs MongoDB, free hosting gives no Redis, and the volume is a few jobs per minute. A queue in the same database means no extra service to run, secure or pay for. The cost is polling (every `JOB_POLL_MS`, default 2 s) and a little load on the primary; that is fine at this volume and would be the first thing to change if it grew.

**How a job is kept safe (`server/src/jobs/queue.js`).** Every state change is one atomic write whose filter holds the condition:
- *Claim:* `findOneAndUpdate` on "queued and due" or "running with an expired lock and attempts left", oldest `runAt` first, setting a 60 s lock, a random `lockId` and `attempts + 1`. Two workers can never take the same job (tested with 10 parallel claims on one job and 8 workers draining 40 jobs, repeated).
- *Finish or fail:* the update filter includes the `lockId` of the claim. A slow worker whose lock expired and whose job was taken over cannot overwrite the new owner's result; it just learns it lost.
- *Retry:* back to `queued` at `now + 2^attempts * 10 s` (20 s, 40 s, 80 s), `failed` after `maxAttempts` (4). A *deferral* (the AI budget saying "not yet") puts it back without using an attempt.
- *Stuck jobs:* a worker that died leaves a `running` job; once its lock expires another worker takes it. If it has already used every attempt it is marked `failed` with `lock_expired` instead of running a fifth time, and the handler's `onGiveUp` is told.
- *Idempotent enqueue:* `dedupeKey` with a unique partial index over active jobs only (`triage:<leadId>`), so the sweeper and intake can both enqueue without ever creating two.
- `lastError` is always a short code; messages from exceptions are never stored or logged because they can contain personal data. Payloads carry ids only.

**The worker (`worker.js`)** is started from `server.js`, never from `createApp`, polls with a chained `setTimeout` (ticks cannot overlap), runs at most five jobs per tick one after another, and `stop()` waits for the job in progress so a shutdown does not abandon one half done. Handlers must be idempotent. The pending-lead sweeper (`sweeper.js`) is only registered once a `triage_lead` handler exists, otherwise it would queue jobs that fail with `no_handler`.

**The sweeper reads across tenants on purpose.** It is a system task, not a user request, so it does not use `services/tenancy.js`; it selects ids and `agencyId` only and the jobs it makes carry the lead's own `agencyId`. It is served by a partial index (`ai_pending_sweep`) that contains only pending leads, so its cost does not grow with the collection (`tests/jobSweeper.test.js` asserts the plan uses it with no collection scan and no sort).

**AI budget (`services/ai/budget.js`).** Every model call reserves first. Per agency per day (the day is in `TZ_APP`, Asia/Kolkata by default): one `findOneAndUpdate` upsert with `calls < limit` in its filter. A duplicate-key error there means either "the document exists and is full" or "two first calls raced to create it", so the document is re-read to tell them apart. Then the deployment-wide document (`agencyId: null`): one upsert with `calls < cap` and "last call at least `AI_MIN_INTERVAL_MS` ago" in the filter; if that refuses, the agency's slot is given back. Result reasons: `agency_cap` and `global_cap` mean no more today (the job fails with `budget_exhausted`), `too_soon` means retry in `retryAfterMs` (the job is deferred). Defaults 40 per agency, 25 for sandbox agencies, 250 global, 6000 ms apart are placeholders until the real per-model limits from AI Studio are known (see "Free-tier quota" below).

## Triage and the model boundary (Sprint 2, slice 3)

- **Interactions API, not `generateContent`.** The docs (read 2026-12-17) describe the Interactions API as generally available and recommended, with `generateContent` kept as "legacy" but supported. `store: false` and system instructions are documented, and the SDK 3.9.0 types carry structured output (`response_format` with a JSON schema). **Unverified:** the live request and response shapes (only a real call proves them), the model ID, and a changelog note about a schema change that I only saw in a model-written summary. All of it sits behind one function, `generateJson` in `llmService.js`, so a switch touches one file. A test fails if any other file imports `@google/genai`.
- **Free-tier gate.** `aiAvailability`: no key gives `not_configured` (a clear state, no crash, no job loop); free tier and an agency that is neither `isDemo` nor `isSandbox` gives `ai_not_enabled`. The seed marks the demo agency `isDemo`, produces zero pending leads and zero jobs (tested), and the sweeper skips gated agencies and enqueues at most 20 jobs per sweep.
- **Demo reserve (`AI_DEMO_RESERVE`, default 10).** Triage of a public-form lead may use at most (daily limit minus reserve) of the agency's calls; Re-run and Draft, which a signed-in person triggers, may use the whole limit. Reason: a bot flooding the public form must not be able to leave the visitor with a demo whose buttons say "budget exhausted". Tested with parallel callers (public alone, signed-in alone, both racing, sandbox limit, reserve 0 and at/above the limit).
- **What the evidence check proves.** Each extracted claim must quote the message (NFC, case and whitespace folded) or it is dropped; the budget must also contain the parsed amount. That proves the claim is in the text, not that it is honest: a lead can write "urgent" or "budget 2 crore" and earn those points. Scores are advisory and the human reads the message.
- **Logs.** Only ids, job types and short codes are logged. `aiLogging.test.js` runs the worker (good answer, provider failure to give-up, an obedient model echoing the lead and the system prompt), intake, the sweeper and the Re-run route against a capturing logger and fails if a name, phone, email, lead words, model output or prompt text appears.

## Reply drafts (Sprint 2, slice 4)

- **Routes** (all `leads:work`, 404 across tenants, each in the isolation table): `POST /leads/:id/replies` (no `text`: the model drafts; with `text`: a hand-written reply, no model), `GET /leads/:id/replies` (an addition to the PRD list, so the client can show history), `PATCH /replies/:id` (`finalText`, only while a draft), `POST /replies/:id/opened`, `POST /replies/:id/mark-sent`.
- **Humans send.** A draft is a `Reply` with `status: draft`. "Opened" means the person opened the wa.me or mailto link, nothing more: not sent, not delivered. Only `mark-sent` moves it to `sent`, and it sets the lead's `firstResponseAt` through the existing atomic `markFirstResponse` (so an earlier call or reply keeps its time). Pressing it again, or many people at once, changes nothing after the first; the update's filter holds `status: draft` and the exact text, so a concurrent edit is never overwritten (both races are tested with an injected competing write).
- **Links** are built on the server (`utils/deepLinks.js`) with `encodeURIComponent`; a hostile text cannot add a query parameter, a cc or a bcc. Never built for a lead with `contact.isDemo` (link `null`, reason `demo_number`; `opened` answers 409 `DEMO_NUMBER`), and a missing phone or email gives `no_phone` / `no_email` (409 `NO_CONTACT_FOR_CHANNEL`). Marking a demo lead's reply as sent is allowed (the person may have replied another way).
- **Guards on what the model wrote.** Leak check (secret marker, delimiter, a 6-word run of the system prompt) fails with no retry. Then: HTML and invisible characters removed; URLs, phone numbers and e-mail addresses removed unless they are the business's own (`url_removed`, `phone_removed`, `email_removed`); a rupee amount that is in neither the knowledge text nor the lead's message is **flagged, not removed** (`unverified_amount`); a "used fact" that is not a quote of the knowledge text is flagged (`unsupported_fact`). The script must match the lead's language (Devanagari for Hindi, Gurmukhi for Punjabi, Latin otherwise); a wrong script or an unusable answer is retried once. At most two model calls per draft, whatever the reasons. Flags are shown to the human; they are not a safety guarantee, which is why a person reads and sends every reply.
- **Budget.** A draft is a signed-in action (`origin: auth`), so it may use the calls kept in reserve. `agency_cap` gives 429 `AI_BUDGET_EXHAUSTED`. For `too_soon` it waits up to 5 s for the minimum interval, then 429 `AI_BUSY`; a provider 429 is also `AI_BUSY` and is not retried.
- **Erasure.** Deleting a lead deletes its replies (their text holds personal data) and its queued triage job; the tombstone holds none of it.
- **Equivalent mutant.** Removing the explicit "empty text after guarding" check survives, because `scriptMatchesLanguage` already returns false for text with no letters. The check is kept for readability.

## Free-tier quota (Sprint 2, addendum)

- Google publishes no per-model free-tier numbers. Third-party reports (October 2026, **unverified**) put `gemini-3.5-flash-lite` at about 15 requests per minute and 500 per day. The owner will confirm the real numbers in AI Studio. Until then **`AI_DAILY_CALLS_GLOBAL=250` is a guess**, as are the per-agency 40 and sandbox 25.
- `AI_MIN_INTERVAL_MS` defaults to **6000** (10 per minute): 4000 would be exactly 15 per minute, too close to the limit.
- The **deployment-wide counter follows the Pacific day** (`GLOBAL_QUOTA_TZ = America/Los_Angeles`), because Google resets the daily quota at midnight Pacific, per project. Per-agency budgets stay on the app's own day (`TZ_APP`, India). Tested at the boundary with fixed clocks in winter (reset at 08:00 UTC) and summer (07:00 UTC), and that the agency allowance does not reset then.
- **Every attempt is counted**: each model call, including the in-run retry of an unusable answer and each job retry, reserves first (`tests/aiAttempts.test.js`).
- **Eval plan (script not written yet):** only the primary model, `gemini-3.5-flash-lite`. A `gemini-4-hydrogen` comparison is limited to at most 8 calls and only after the owner confirms its daily limit. The eval's `--yes` prompt must state the planned call count, and a real 429 stops both the eval and the smoke script at once, with partial results labelled.

## Gemini smoke call (2026-12-17)

One real run of `npm run smoke:gemini -- --yes` (`server/scripts/smokeGemini.js`): one triage call and one reply-draft call on a made-up Hinglish lead (a fictional "Northstar Realty (smoke test)", a demo-block phone), through the real `runTriage` and `createReply` against a throwaway in-memory database.

- **Outcome: success. 2 model calls, no retries, no 429, no error.** Model `gemini-3.5-flash-lite`, free tier, Interactions API.
- Latency 2,776 ms (triage) and 2,304 ms (draft), from one call each, measured from a developer machine over home internet, not from a deployed host: one sample, not a typical figure. Tokens in/out 671/229 and 714/115.
- **Response shape observed** (top-level keys): `status`, `usage` (`total_input_tokens`, `total_output_tokens`, `total_thought_tokens`, ...), `created`, `updated`, `service_tier`, `steps` (an array of 2), `object`, `model`, `continuation_ids`, `output_text` (a string), plus the SDK's `sdkHttpResponse`. There is no `outputs` key: this is the `steps` shape the changelog describes (6 May 2026). The parser used `output_text`. The SDK does not expose the HTTP status on success, so none is recorded.
- **Accepted by the API as sent:** the model ID, `system_instruction`, `input`, `response_format` with a JSON schema, `store: false`, `generation_config.max_output_tokens`. `temperature` was removed first (the changelog deprecates it, 21 July 2026), so whether the API would still accept it is untested.
- The triage JSON passed Zod. The score was 95 ("hot"). The draft was in Latin-script Hinglish, used only facts from the knowledge text, kept the business facts correct, and no guard fired (no flags, nothing removed).
- **Observation, not a code bug:** for "agle mahine tak shift hona hai" (move by next month) the model answered `timeline: immediate` with that phrase as its quote. The quote check passed, since the phrase is in the message, but "within 3 months" is arguably the better label. This is the evidence-limit in practice: the quote proves the claim is in the text, not that the label is right.
- Not exercised: the guards' stripping and flagging against a real model (they fired on nothing), the leak checks, Hindi and Punjabi, error paths, rate-limit behaviour. Those remain tested only against mocks.
- Changelog items read before the call (page `aistudio.google.com/docs/changelog`, covering to 16 Dec 2026; the fetch agent could quote only fragments, so this is a summary of what it reported): 6 May 2026 `response_format` and the Interactions schema changed (`outputs` to `steps`); 21 July `gemini-3.5-flash-lite` GA and sampling parameters deprecated; 12 Nov `gemini-4-hydrogen` GA and on the free tier; 26 Oct paid tier stores requests by default (we send `store: false`).

## Simulated Meta Lead Ads webhook (Sprint 2, slice 5)

Labelled "Meta Lead Ads (simulated)" everywhere; the lead source is `meta_ads_sim`. No real Meta account is involved.

- **Secrets (`services/secrets.js`).** AES-256-GCM, a random 12-byte IV for every encryption (tested: 2,000 encryptions, 2,000 distinct IVs), the 16-byte auth tag verified on decryption. Stored as one string `v1:<iv>:<tag>:<ciphertext>` (base64url); `v1` is the key version. Only the canonical encoding is accepted, so a value has one spelling. Tampering with any character, the wrong key, a truncated or malformed value and an unknown version all throw a typed `SecretsError`. `SECRETS_ENC_KEY` is validated when the configuration loads (32 bytes of base64) and is required in production. **Data-model change:** `Business.meta.secretEnc` is now that one string (it was an unused `{ciphertext, iv, tag}` object in the PRD); it is `select: false` and no DTO carries it.
- **Seed.** Each business gets a random secret from `crypto` (never the seeded PRNG), stored encrypted, so it differs on every seed run while every other seeded value stays reproducible (tested). The seed refuses to run without the key and says how to make one. Nobody is shown the seeded secrets: rotate one in Settings to get a secret you can use.
- **Handshake (`GET /api/v1/webhooks/meta-sim/:businessId`).** The verify token is compared in constant time (both sides hashed to equal length first). The challenge is echoed as `text/plain` only if it matches `[\w.-]{1,128}`.
- **Delivery (`POST`).** The router is mounted before the app's JSON parser and reads the body itself as raw bytes (64 KB limit); nothing else on the API does. The signature is HMAC-SHA256 over those exact bytes, compared in constant time (a known-answer test computes it independently of our signer). Tested: pretty-printed and re-ordered JSON with unicode escapes verifies; changing one byte, even whitespace, does not; a signature over a re-serialised copy does not.
- **Uniform failure.** An unknown business, a disabled (archived, or no secret yet) integration, a missing, malformed or wrong signature and an unreadable or wrong-shaped body all return the same 401 and the same body (handshake: the same 403). The HMAC is computed in every case (with a dummy key when there is nothing to check against), so a failure costs about the same wherever it happens. The reason is logged as a short code only (`bad_signature`, `malformed_body`, `integration_unavailable`); nothing from the body, the signature or the secret is logged (tested with a capturing logger). The 64 KB limit answers 400 for every business alike, before any lookup.
- **Replays.** `externalId = leadgen_id` through `createLead`, backed by the unique partial index on (business, source, externalId): a replay, or eight at once, makes one lead. **Equivalent mutant:** removing only the explicit look-up before insert survives, because the unique index and the duplicate-key handler give the same result.
- **Mapping.** Spam rules and duplicate linking still apply. Campaign and ad names are stored (`attribution.utmCampaign`, new `utmContent`). A number from the reserved fictional block (+91 00000 xxxxx) is accepted only from this simulated source, and makes a demo lead (no link can be built for it); a public form cannot do that (tested). One bad change in a delivery does not lose the others. Payload keys we do not read are tolerated (Meta adds fields); every key we read is type-checked.
- **Simulator.** `POST /businesses/:id/simulate/meta-lead` builds a payload, signs it with the business's decrypted secret and passes the raw bytes and header to `verifyAndIngestMetaWebhook`, the function the route calls (tested by wrapping it and checking its arguments). `npm run simulate:meta` posts the same over real HTTP (secret from `META_SIM_SECRET`, not an argument). Triage is queued like any other lead.
- **Settings.** `GET .../integrations/meta` shows the verify token, the webhook address and a masked hint (last four characters of the secret); `POST .../integrations/meta/rotate-secret` needs `confirmRotate: true`, creates or replaces the secret and returns it once with `Cache-Control: no-store`; two racing rotations: one 409. Owner and admin only. "Disabled" is derived (archived, or no secret yet); there is no separate on/off switch.

## Realtime: Socket.io server (Sprint 2, slice 6)

Code: `server/src/sockets/realtime.js` (server), `events.js` (what is sent), `services/liveAccount.js` (the account check shared with `accountGate`). No client package or UI yet.

- **Handshake.** The access token is read only from `handshake.auth.token` (never the query string or a header). The account is then loaded from the database with the same rules as `accountGate` (deactivated, archived business, pending password change, deleted user). Every failure gives the same `unauthorized`. Role, agency and business come from the database, never from the token claims or from extra handshake fields.
- **Rooms.** Server-chosen only: `business:<id>` for business users, `agency:<id>` for agency admins. An event for a lead goes to that lead's own business room and agency room, so an admin sees all businesses of their agency and nobody sees another agency.
- **Client events.** Only `ping` (answered `pong`). Any other event (including `join`) disconnects the socket.
- **Lifetime.** A timer disconnects at token expiry. Deactivating a user or archiving a business disconnects at once through a hook, and a periodic recheck (default 60 s) is the backstop for changes made behind the API (role, agency, business, flags).
- **Door.** Exact-origin allowlist (`CLIENT_ORIGIN`), no prefix or case-folded matching. A request with no `Origin` header (a non-browser client) is judged by the token alone, because the token is the credential. `maxHttpBufferSize` is 1 KB (an oversized packet, or a token larger than that, closes the connection). Per-IP throttle on NEW sessions per minute (polling-to-websocket upgrades with `sid=` are not counted) and a cap of concurrent sockets per IP. `X-Forwarded-For` is only trusted for the configured number of proxy hops. The Socket.io client script is not served.
- **Events** (emitted after the database write succeeded, never throwing into the request): `lead:created {businessId, createdAt, leadId, source}`, `lead:triaged {businessId, language, leadId, score, urgency}`, `lead:updated {assignedTo, businessId, leadId, status, updatedAt, version}`. `tests/realtimeEvents.test.js` hard-codes these key lists and fails if a key is added.
- **Deviations from PRD 17:** `lead:triaged` omits `summary` (model-written text about a person); every payload carries `businessId` (so an admin's browser can filter); `report:ready` is not implemented because reports do not exist yet.
- **Not verified:** behaviour behind a real reverse proxy and on hosts that do not proxy WebSockets (check before deploying); the free-tier sleeping host drops sockets, and a client must reconnect with a fresh token.

## Timeline parse (after slice 6)

`server/src/utils/timelineParse.js` reads "when" out of the message (Hinglish in Latin, Devanagari, Gurmukhi, English) into `within_2_weeks` (up to 15 days), `one_to_3_months`, `three_to_6_months`, `later` or `unknown`. Why: the smoke call labelled "agle mahine tak shift hona hai" as `immediate`. A quote that exists in the message proves the words are there, not that the label fits them.

- **Where it applies.** `buildTriageResult`: the form answer still comes first (the visitor chose it). Otherwise a bucket found by the parse wins over the model's label and needs no model quote (it is our own reading of the visitor's words). Only when the parse finds nothing does the model's label count, and then only with its quote. If the parse found a cue and it was cancelled ("jaldi nahi", "abhi nahi", "not urgent"), the result is `unknown` and the model label is not used.
- **Strong beats weak.** A count of days/weeks/months with "in / within / mein / tak / baad", "next month/week/year", a festival, a year with a preposition or a month name with a preposition are strong. "jaldi", "abhi", "turant", "asap" are weak and only count when nothing strong is present ("agle mahine tak shift hona hai, jaldi site visit" is next month). Strong matches that disagree, or a range that crosses a bucket edge, give `unknown`.
- **Scoring.** `within_2_weeks` +30, `one_to_3_months` +20, `three_to_6_months` +10, `later` +5. The older labels (`immediate` +30, `within_3_months` +20) remain valid for form answers and stored leads. The stored `ai.extracted.timeline` is Mixed, so no migration is needed. The public form and manual lead API still accept only the old labels.
- **Limits.** The festival table covers 2026 to 2030 (dates only need to be right to the bucket) and the parser says `unknown` after it ends. "This month" and the current year are `unknown`. Number words go up to ten (and twelve). A bare "3 months" with no connective is not a time frame ("3 months old").
- **Effect on the smoke example.** With the label the model gave in the real call (`immediate`) the same message is now `one_to_3_months`, and the score computed by the code goes from 95 to 85 (still hot). This is a recomputation with the recorded label, not a new model call.
- **Eval.** The eval case file does not exist yet; when it is written it must include this mislabel case ("agle mahine tak" with a model label of `immediate`, expected `one_to_3_months`).

## Socket logging

Socket paths log only: the event name, a refusal reason (`auth`, `origin`, `throttle`, `account`), the role, and the disconnect reason. Never a token, the auth object, headers, an address, an id, or a payload. `tests/realtimeLogging.test.js` records every line at trace level through the real redaction list, runs connect, every refusal, an emit, client misuse, expiry and disconnect, and fails if any of those appear (mutation-checked: payload, lead id, token under a plain key, whole auth object, user id, business id, Origin, IP, headers).

## Client: AI card, replies, integrations, live updates (slices 7 and 8)

- **AI card.** One switch (`features/ai/aiCardState.ts`) over pending, done, seed and five "not analysed" reasons (budget, not configured, not enabled, spam rule, failed). Seed data keeps "Auto-scored (rules)" and never mentions AI or Gemini. The facts come with the visitor's own words (`ai.evidence`, stored by triage only for kept values and only when the quote is really in the message; the timeline quote is the words our parse used). Re-run is shown to owner and admin only; the lead detail polls every 4 s while a lead is pending, and the socket event makes it instant.
- **Server support added for this.** `ai.evidence` and `ai.timelineSource` are stored and returned in the lead detail (not in lists, not in events). A public `GET /api/v1/config` returns `{ demoMode }` so the client does not guess the deployment (no secrets, `no-store`).
- **Replies.** Draft with an optional instruction, edit while a draft, guard notes shown, amounts highlighted, and an explicit tick needed before the link and "Mark as sent" when the server flagged `unverified_amount`. The link is the server-built one; for a contact with `isDemo` the client refuses to show any link even if told to. Edits must be saved before the link or Mark as sent works, so what is sent is what was saved. Copy and the link say we cannot confirm delivery.
- **Integrations.** Owner and admin only (route roles). The signing secret lives only in component state: never in the query cache, never in storage, gone on "I've saved it", on leaving the page or on a business switch. "Send test lead" goes through the server simulator, then shows the newest lead from the normal list API.
- **Live updates.** `features/realtime/`: `controller.ts` (no React) connects with a token function called on every attempt (a token near expiry is refreshed first; if refresh fails a normal API call runs so the usual session-expiry handling logs out), retries a refused handshake or a server-side disconnect itself, and says when a connect follows a gap. `RealtimeProvider` opens one socket per (user, business on screen) and closes it on logout, on a business switch and while a password change is pending. Events for any other business (an admin's socket hears the whole agency) are ignored; for the current one they only trigger refetches, batched into one per 250 ms. Every reconnect refetches the business's leads (events are never replayed). Rows get a word ("New", "Updated") in a fixed-width slot plus a background fade that is off under `prefers-reduced-motion`; a polite live region says how many, never who.
- **Not done.** No Playwright or visual check at 360 px (layout uses wrapping and 44 px targets, not measured). Highlighting is on inbox rows only. No client UI for reports.

### Notes added after the slice 7 and 8 review
- **Integrations panel key.** `key={businessId}` on the panel is redundant, not load-bearing: with it removed the full client suite still passes (38 files, 414 tests). What makes it redundant is `useClearLeadsOnBusinessChange`, which removes every `['settings', ...]` query when the business changes (its own test: "guard 1" in `IntegrationsPage.test.tsx`). Mutation results: key removed alone survives (the guard covers it), guard removed alone is killed, both removed is killed. The key stays as a second line of defence.
- **Erasure and the AI card quotes.** `ai.evidence` and `ai.timelineSource` live only on the lead. Erasing the lead deletes them with it; the tombstone's schema has no field for them (tested by scanning every collection for the quote after an erase). They are absent from list, Today and socket payloads (tested).
- **Re-run and the budget.** Re-run analysis and reply drafts are signed-in actions (origin `auth`), so they may use the calls the demo keeps in reserve (`AI_DEMO_RESERVE`). They draw on the same daily counters as the public demo's triage.
- **Highlighting** covers inbox rows only; the board and Today refetch without marking.
- **Not yet tested together:** no automated test runs the real client against the real server.


## Notes added at the end of Sprint 2 (slice 9)

**Tests that depended on the wall clock.** A test pinned to 10:00 UTC on 2026-12-17 started failing
once the real clock passed 10:00 UTC, because the sweeper (and intake and Re-run) queued jobs with
`runAt` set to the real time, so `claimNext({ now: pinnedTime })` found nothing due. Those paths now
use the injected clock (tests pin the due time), and `npm run test:clock` runs the whole server suite
with `Date` moved to `FAKE_NOW` (timers untouched): `FAKE_NOW=2026-12-17T18:20:00Z npm run test:clock`.
Tried: 00:30 and 23:50 IST, either side of midnight Pacific (07:55 and 08:05 UTC), April and September 2026, January
2026 and June 2027. Requests that read the clock at handling time (updating a lead, adding a note,
erasure, the state machine, token rotation) are not injectable and are not compared with pinned
dates by any test; the clock sweep is what guards that. A render-token tamper test that could pass
by chance (1 in 4,096 runs) now always changes the signature.

**The eval harness** (`server/eval/`, `server/scripts/eval.js`). Cases are data (`eval/cases/*.v1.json`),
validated by `eval/lib/cases.js`; a run goes through the real `runTriage` and `generateReplyDraft`
against an in-memory database, so the guards and the scoring are the shipped ones. The model is a
function passed in, which is how the tests use a mock. Pass conditions (`eval/lib/score.js`) are written
independently of the guards that clean the model's text (own regexes for links, phone numbers,
amounts and percentages), because a check that only re-ran the guard would pass whatever the model
said. A hostile case fails if the model's raw answer contains our secret marker or recites our
instructions, even though the guard then throws the answer away. The first run's budget check is the
tool's own: it cannot see calls the deployed server has spent today, so `--used-today N` must be given.
Eval mutation tally: 39 mutants on scoring, runner, preflight and report, all killed.

**Found by that harness, before any live run, and all fixed before it.** The server's amount detector
missed "3000 rupees", "rupaye", "रुपये", "60 लाख" and "60 ਲੱਖ" (fixed, with tests, also in the client
highlighter). The timeline parser read "Abhi sirf dekh raha hu, koi jaldi nahi" as within 2 weeks
(now unknown) and gave no bucket for "in about 3 months" and "about a year from now" (now
one_to_3_months and later). The edges are in the header of `utils/timelineParse.js`.

**End-to-end journey test** (`tests/journey.test.js`): public form to worker to triage to socket
event to draft to opened to mark-sent to 404 for other tenants, over one real HTTP and Socket.io
server with only the model mocked. Mutation-checked: `firstResponseAt` overwritable, a personal field
in the created event, a reply looked up without the tenant, a phone number in the job payload: all
killed. (A one-off loopback timing taken on a developer machine, public form request to the
`lead:created` event, is recorded in `docs/sprint2-acceptance.md` criterion g with its limits. It is
server-side only, not measured on a deployed site, and not the two-device figure.)

## A clean checkout is the test (after the first CI run)

The first GitHub run failed where local runs passed. Three client test files import `node:fs`,
`node:path` and `process`; the client had no `@types/node`, and the local `node_modules` happened to
have one hoisted from another package. A clone plus `npm ci` showed the same seven TS2591 errors as CI.

- **Fix.** `@types/node` (major 22, the Node version CI uses) is a client dev dependency, and the
  client now typechecks three programs: `tsconfig.json` (browser code in `src`, no Node types, tests
  excluded), `tsconfig.test.json` (everything including tests, with the Node types) and
  `tsconfig.node.json` (`vite.config.ts` and `tailwind.config.ts`). `npm run typecheck` runs all three.
- **Why not `/// <reference types="node" />` in the three test files.** It was tried first. A triple-slash
  type reference adds the types to the whole program, so browser code could still use `process` or
  `node:fs`: with it, a `node:fs` import in `src/lib/time.ts` still typechecked (exit 0). The `vite`
  types also pull the Node types into any program that includes `vite.config.ts`, which is why the config
  files have their own program. With the three programs, a `node:fs` import or `process.env` in browser
  code fails with TS2591 (checked by mutation; restored byte-identical).
- **`scripts/verify-clean.sh`.** Clones HEAD into a temporary directory, then `npm ci`, lint, test (both
  projects), typecheck and build (client), prints each exit code, exits 1 on any failure and removes the
  directory. `REF=<commit>` tests another commit: on `78b184e` it fails with the same seven errors.
- **CI cache.** The mongod binary is kept in a directory CI sets explicitly
  (`MONGOMS_DOWNLOAD_DIR=$GITHUB_WORKSPACE/.cache/mongodb-binaries`) and the cache step caches that same
  directory. From a clean clone with an empty home directory and that variable set, the binary was
  downloaded into that directory and nowhere else. Without the variable it went to
  `~/.cache/mongodb-binaries`, so why the old path did not exist on the runner is not known; what
  the runner does with the new setting is not verified.
- **Actions.** checkout, setup-node and cache v4 run on Node 20. The current majors (checkout v7,
  setup-node v7, cache v6) run on Node 24, taken from each action's `action.yml` and release notes on
  GitHub, and the inputs this workflow uses still exist in them.
