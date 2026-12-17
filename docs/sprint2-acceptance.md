# Sprint 2 acceptance report

Walks every Sprint 2 criterion in PRD Section 18, one verdict each: **met**, **partly met** or
**not met**. A verdict says what was observed. Where a person has to look, it says **manual check
needed** and points at the step in [manual-qa-sprint2.md](manual-qa-sprint2.md). Nothing here was
observed that is not shown; the list of what could not be verified is at the end.

Written on 2026-12-17 on branch `pivot/jawab`. The counts it quotes are in "Evidence of the build" at the end.

## Summary

| # | Criterion (PRD 18, Sprint 2) | Verdict |
| --- | --- | --- |
| a | The 90-second demo, steps 1 to 4, works on the deployed site from a phone | **Not met** (nothing is deployed) |
| b | Hinglish "budget 60 lakh tak" + "jaldi": budget max ₹60 lakh, `immediate`, `hot`, visible reasons | **Partly met** (met with a mocked model; not seen with the real model on a deployed site) |
| c | Punjabi draft in Gurmukhi; outside URL removed; amount not in the knowledge text highlighted | **Partly met** (guards and UI proven in tests; a real model's Punjabi draft not seen) |
| d | Simulator creates a lead through HMAC; tampered body rejected; replayed `leadgen_id` makes no duplicate | **Met** (automated tests) |
| e | AI budget exhaustion gives a clear message and no API call (test) | **Met** (automated tests) |
| f | `npm run eval` run once with the owner's approval, results recorded with date and model | **Not met** (harness built and tested; not run, by instruction) |
| g | A new lead appears on a second logged-in device within about 2 s, measured and recorded | **Not met** as stated (the two-device figure was not measured; a server-side figure was) |

## The criteria, one by one

### a. The 90-second demo, steps 1 to 4, on the deployed site from a phone

**Not met.** There is no deployment, so there is no deployed site and no phone run.

What exists: the script written against the interface as built ([demo-script.md](demo-script.md)),
with a fallback line for every place the AI card can say "Analysing…" or "Not analysed yet"; and the
click-by-click check ([manual-qa-sprint2.md](manual-qa-sprint2.md), section 10). Automated pieces of
the same path: `tests/journey.test.js` (public form to a sent reply on one real HTTP and socket
server), the client suites `LiveUpdates`, `LeadDetailAi` and `LeadDetailReply`.

Manual check needed: QA step 10.1 locally, then 10.3 on a deployment.

One difference between the PRD wording and the interface: the PRD's step 3 describes the inbox row
as "₹60 L max · Sector 70 · Flat · 2 BHK · Immediate". Once the analysis is done the row shows a
message preview, one line of extracted facts (budget, first place, requirement, for example
**₹60L max · Sector 70 · 3BHK flat**; no timeline or intent on the row), the score chip (for example
**Hot 100 · AI-scored**) and the awaiting-reply time. The quotes behind the values and the summary
appear only in the lead's analysis card (**What the AI found**); the list response carries neither.
Seed leads show the same facts line with the label **Auto-scored (rules)**. The script describes what
is built.

### b. Hinglish "budget 60 lakh tak" + "jaldi"

**Partly met.**

Met, with a mocked model:
- `tests/triage.test.js > a good answer > is stored with code-computed score, evidence-checked fields and traceability`: for `2BHK chahiye Sector 70 ke paas, budget 60 lakh tak, jaldi chahiye` it stores `budgetMinPaise: null`, `budgetMaxPaise: 600000000` (from our own parse of "60 lakh tak", an upper bound only), `timeline: 'within_2_weeks'`, `urgency: 'hot'`, `language: 'hinglish'` and the seven reasons ("Lead wants to buy (+25)" … "Specific requirement stated (+5)").
- `tests/journey.test.js` runs the same enquiry from the public form through the worker and checks the stored result and the owner's view over HTTP.
- `tests/scoring.test.js > the PRD example: Hinglish "60 lakh tak, jaldi" with a phone is hot only with enough rules`.
- Client: `LeadDetailAi.test.tsx > AI card: every state > done shows summary, score and band, the rules list, the facts with their words, and the language`.

The label: the PRD says timeline `immediate`. The code now stores the bucket `within_2_weeks` (the
owner's decision, taken with the timeline parser); `immediate` remains a legacy label and still
scores 30. So the criterion holds with the renamed bucket.

Not met: "verified on the deployed site with the real model". One real smoke call on 2026-12-17
returned a valid triage for a similar fictional message (recorded in the engineering notes). That is
one call, not a verification of this criterion. Manual check needed: QA step 4.2 (record the seconds
it took, the PRD target is about 10).

### c. Punjabi draft in Gurmukhi; outside URL removed; unknown amount highlighted

**Partly met.**

Met in tests (mocked model):
- Gurmukhi: `tests/replyDraft.test.js > a good draft > Hindi in Devanagari and Punjabi in Gurmukhi are accepted for those leads`. A draft in the wrong script is retried once and then fails with nothing saved: `wrong script > is retried once, then the draft fails and nothing is saved`.
- Outside URL removed: `guardrails on what the model wrote > strips a URL, a phone number and an e-mail it was not given; keeps the business website and number`, and `an obedient model and hostile text > an obedient model that writes the attacker URL and a huge discount: URL removed, amount flagged`.
- Amount flagged: `flags (does not remove) an unverified rupee amount; an amount from the knowledge text is fine`.
- Amount highlighted in the UI: `LeadDetailReply.test.tsx > reply composer: flagged amounts need an explicit tick > the amount is highlighted, and the link and "Mark as sent" stay off until the box is ticked`.

A gap found and fixed during this slice: the server's amount detector only recognised `₹`, `Rs`,
`INR` or a Latin unit (lakh, crore, k). "3000 rupees", "3000 rupaye", "३००० रुपये", "60 लाख" and
"60 ਲੱਖ" were not flagged, so a Hindi or Punjabi draft inventing a price would have carried no warning.
Fixed in `server/src/services/ai/guards.js` and in the client highlighter
(`replyText.ts`), with tests (`tests/aiGuards.test.js`: `reads amounts written with a currency word…`,
`reads Devanagari and Gurmukhi units and digits…`, `matches the precomposed and the decomposed
spelling…`, `guardReplyText: amounts written with words are flagged like symbols`; client
`replyText.test.ts`). It was found by the evaluation's own, independently written amount check.

Not met: a **real model's** Punjabi draft has not been seen. Manual check needed: QA step 6.3, and the
reply and hostile cases of the evaluation once it is run.

### d. Simulator, HMAC, tampered body, replay

**Met**, by automated tests.

- HMAC scheme: `tests/metaWebhook.test.js > the signature scheme itself (independent of our own signer) > is HMAC-SHA256 over the raw bytes, hex, prefixed "sha256=": what Meta sends`.
- The simulator goes through the same verification: `tests/integrations.test.js > POST /businesses/:id/simulate/meta-lead ("Send a test lead") > goes through verifyAndIngestMetaWebhook with the raw bytes and a valid signature made with the decrypted secret`, and `makes a labelled meta_ads_sim demo lead and queues triage like any other lead`.
- Tampering: `metaWebhook.test.js > failures all look the same > unknown business, wrong or missing or malformed signature, wrong secret, archived, no secret, unreadable body: one status, one body, nothing created` and `a signature made over a re-serialised copy of the body is rejected (the raw bytes are what count)`. There is no test whose name says "tampered"; a body changed after signing is a signature that does not match the bytes, which is the case those tests cover.
- Replay: `metaWebhook.test.js > replays > the same leadgen_id again is a success and creates no second lead`, `eight simultaneous deliveries of one lead make exactly one`, `integrations.test.js > … the same leadgenId again is a replay: no second lead, and the response says so`.

Not checked by a person: the **Send test lead** button in a browser (QA section 5) and the script
`server/scripts/simulateMetaLead.js` against a running API.

### e. Budget exhaustion: clear message, no API call

**Met**, by automated tests.

- `tests/triage.test.js > budget > exhausted: no call at all, the lead shows failed/budget_exhausted, the job completes`.
- `tests/replyDraft.test.js > gate and budget > when the day is used up: AI_BUDGET_EXHAUSTED and no model call`.
- `tests/aiBudget.test.js > AI_DEMO_RESERVE: …` (the reserve and 30 parallel public callers: never more than the limit).
- The message the person reads: `LeadDetailAi.test.tsx > AI card: every state > budget: "Not analysed yet" with the reason` ("Today's AI limit has been reached, so this lead was not analysed.").

Manual check needed to see it on a screen: QA step 4.6.

### f. `npm run eval` run once with the owner's approval

**Not met.** It was not run, by the owner's instruction (the owner reviews the cases first).

What exists: 62 cases committed before the runner (`server/eval/cases/`, commit `dfc26d6`), a runner
that prints its plan and refuses without `--yes`, checks the model and the daily budget, stops at
the first 429 and writes a labelled partial result, and a results file that today says "No live run
yet" ([eval-results.md](eval-results.md)). The runner, the scoring and the report are tested with a
mocked model. **No accuracy, budget-match, timeline, language or injection figure exists.** The PRD
says "both case files"; the owner asked for three (triage, reply, hostile), which is what exists.

What running it needs: the owner's approval and `--used-today N` (the number of calls the real
deployment has already spent today, which this tool cannot see).

### g. A new lead on a second device within about 2 seconds

**Not met** as written: no two-device run was done, so there is no figure for it.

What was measured, and what it does and does not mean. **This is a server-side loopback figure from
one developer machine, not a figure from a deployed site, and not the criterion.** A throwaway test
(not kept in the repo) posted 25 public form submissions to a real HTTP and Socket.io server on
loopback and timed each from the request to the `lead:created` event arriving at a connected client:
median 8.5 ms, p95 12.9 ms, max 35.3 ms (n = 25). The event arrives about when the HTTP answer does.
This excludes the network, the host, the browser's refetch of the list, rendering, and a second
physical device. It only shows the server code is not the slow part. Do not quote it as how fast the
product is.

Automated pieces: `tests/realtimeEvents.test.js` (exact payload keys, no personal data, emitted only
after a successful write), `tests/realtime.test.js` (handshake, rooms, expiry), client
`LiveUpdates.test.tsx` (a new lead refetches the list and shows **New**; reconnect refetches).

Manual check needed: QA step 1.3 (record the seconds) and 2.2 to 2.5.

## The Sprint 2 build list

| Item | State |
| --- | --- |
| `llmService` (mocked in tests) | Built. Only file that imports the SDK. One real smoke call made on 2026-12-17 |
| `AiUsage` budget | Built (per-agency day in IST, global day on Pacific time, minimum interval, demo reserve). The global cap of 250 is a guess |
| Job queue and worker | Built (atomic claim, backoff, stuck-lock recovery, in-process worker, pending-lead sweeper) |
| Triage service, `inrAmount`, scoring, language | Built. Timeline buckets are read by our own parser first; known weakness listed below |
| Reply drafts with guardrails | Built |
| Reply composer UI, WhatsApp and e-mail links, mark as sent | Built |
| AI card states | Built, every state tested. Not seen by a person |
| Socket.io server and client (rooms, auth, events, live inbox highlight, indicator) | Built. Highlight is inbox rows only |
| Simulated Meta webhook, integrations settings, simulator button and script | Built |
| `npm run eval` with the case files | Built, tested with a mocked model, **not run** |
| Demo-mode banner | Built |

## Differences from the PRD and known weaknesses

- Timeline label `immediate` is now the bucket `within_2_weeks` (see b).
- Inbox row versus PRD step 3 (see a): the row has budget, place and requirement but not timeline or intent.
- **Timeline reader**: "Abhi sirf dekh raha hu, koi jaldi nahi" and its Hindi and Punjabi equivalents used to be read as "within 2 weeks". That was fixed before the first live run (see `docs/eval-results.md`). Two cases (`t02`, `t05`) still show the parser finding nothing where a human sees a bucket; the model's label is then used if it quotes the message. These are expected to show as misses in the first evaluation.
- Re-run and reply drafts spend the same daily AI budget as the public demo's triage.
- Meta Lead Ads is a simulation by design.
- Hindi and Punjabi wording in the interface has not been read by a native speaker.

## What could not be verified

- Anything on a deployed site, on a real phone, or through a real proxy. Nothing is deployed.
- Any real-model behaviour beyond the single smoke call: accuracy, Punjabi drafts, injection resistance, latency, token use.
- The two-device 2-second figure, the 10-second triage figure, WhatsApp opening on a phone.
- Node 22: the machine runs Node 24.15.0; only CI would exercise 22. CI has a workflow that has not been observed running.
- Accessibility with a screen reader or Lighthouse.
- The manual QA script has not been run by anyone.

## Evidence of the build

Observed on 2026-12-17 on the code of commit `f19dc91` (the commits after it change documents only):

- `cd server && npm test`: 65 test files, 1,869 tests, all passed; `npm run lint` clean.
- `cd client && npm test`: 38 test files, 426 tests, all passed; `npm run lint`, `npm run typecheck` and `npm run build` clean.
- The server suite also passed with the system clock moved to other times of day and across the Pacific day boundary (`FAKE_NOW=<time> npm run test:clock`; the times tried are in the engineering notes).
- Node 24.15.0 locally; Node 22 is the target and is exercised only by CI.

The full command output on the final commit is in the hand-off report for this stretch, not copied here, so this file cannot go stale against it.
