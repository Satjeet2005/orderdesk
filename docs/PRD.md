# Jawab: Product Requirements Document v2

**Version:** 2.0 (supersedes the OrderDesk PRD v1)  **Owner:** Satjeet Singh
**Audience:** Claude Code (builder) and the owner (reviewer)
**Status:** Ready to build, starting with Sprint 0 (pivot)

> **Working name:** "Jawab" (Hindi/Punjabi for "reply"). The earlier idea "LeadDesk" is already the name of an existing contact-centre software company, so it is not used. The product name lives in one constant (`APP_NAME`) so it can be changed in one place. Check for name conflicts before any public launch.

---

## 0. How to use this document (instructions for Claude Code)

1. Read this whole PRD and `CLAUDE.md` before writing code. This PRD replaces the OrderDesk PRD, which is archived at `docs/archive/PRD-orderdesk-v1.md` for history only.
2. Work **one sprint at a time** (Section 18). Start each sprint with a short plan and wait for approval. End each sprint by running its acceptance criteria and reporting pass or fail with evidence.
3. This PRD is the source of truth. If something is ambiguous, conflicts, or seems wrong, **ask**. Do not silently expand scope.
4. Anything in Section 3.2 (non-goals) or marked **[STRETCH]** is not built unless the owner says so.
5. The decisions already made while building OrderDesk (Appendix A) still apply. Do not re-litigate them.
6. The owner is a fresher building this as a hiring portfolio. Prefer clear, conventional code. Add short comments where a design choice is non-obvious. The owner must be able to explain every part.
7. **Never invent numbers** (accuracy, speed, counts, scores). Report only what was measured, with the date, and say when something was not measured.

---

## 1. Product overview

### 1.1 One line
Every enquiry a local business gets from its website or ads lands in one inbox. AI reads it in the customer's own language, pulls out what matters, and drafts a reply. A human approves and sends it in one tap. The agency that runs the business's marketing gets a report that proves the marketing worked.

### 1.2 The problem
Local businesses in India (real-estate brokers, clinics, coaching institutes, salons) get enquiries from website forms, Facebook and Instagram ads, and walk-ins. The enquiries are scattered, written in a mix of English, Hindi, Hinglish and Punjabi, and often answered hours or days late. Fast replies win customers, and slow ones lose them to competitors. Separately, the agencies that run these businesses' ads struggle to prove what their marketing produced, which makes monthly retainers easy to cancel.

### 1.3 Who uses it
| Persona | Role in app | What they need |
|---|---|---|
| Agency admin (a digital marketing agency) | `agency_admin` | Manage many client businesses, see which clients get leads and how fast they respond, send each client a weekly proof-of-results report |
| Business owner (e.g. a property broker in Mohali) | `business_owner` | See every enquiry in one place, know which are hot, reply fast, configure the form and business facts, view results |
| Business staff (front desk, sales executive) | `business_staff` | Work the inbox and pipeline, reply, log calls, set follow-ups |
| The enquirer (the end customer) | none (no login) | Fill a short form or click an ad, and get a fast, relevant reply on WhatsApp |

### 1.4 Demo vertical
The seeded demo focuses on **real estate in the Mohali / Chandigarh tricity area**, with two smaller seeded businesses (a dental clinic and a coaching institute) to show the engine is vertical-agnostic. All businesses, people, phone numbers and messages in the seed are **fictional**.

### 1.5 Why it exists (portfolio goals)
It must demonstrate, on a deployed site that works on a phone:
- MongoDB schema design for a multi-tenant app (agency → businesses → leads), with strict tenant isolation, indexes and aggregation pipelines.
- Express REST API design, JWT auth with roles, webhooks with HMAC verification, idempotency, and a state machine with optimistic concurrency.
- React + Tailwind UI that is mobile-first and accessible.
- **AI that does real work under human control:** extraction and reply drafting with Gemini, validated output, rule-based scoring, no automatic sending.
- Agile delivery: sprints, demos, clean commits.
- Business judgement: the product solves a problem an agency can sell, and the README explains what was cut and why.

### 1.6 Project-level success criteria
- Deployed app with demo logins on the login page and a demo banner.
- The 90-second demo (Section 19) works end to end on a phone against the deployed site.
- All sprint acceptance criteria pass. CI is green.
- Real, dated evaluation results for AI triage are in the README.
- README is written business-first (Section 22), with a separate engineering notes page.

---

## 2. Roles and permissions

### 2.1 Tenancy model
```
Agency (tenant root)
 ├─ Users with role agency_admin (agencyId set, businessId null)
 └─ Businesses (many)
     ├─ Users with role business_owner / business_staff (agencyId and businessId set)
     ├─ Leads, Replies, Reports, AdSpend, Imports
```
**Every tenant-scoped document stores `agencyId` and `businessId`** (except Agency and agency-level users). Every query on tenant data must be filtered by scope from the authenticated user, never from client input alone.

### 2.2 Permission matrix
| Capability | agency_admin | business_owner | business_staff |
|---|---|---|---|
| See businesses | all in own agency | own | own |
| Create / archive business | yes | no | no |
| Edit business profile, knowledge, form, integrations | any in agency | own | no |
| Manage users | owner/staff of any agency business | staff of own business | no |
| View / work leads (status, notes, replies, follow-ups) | any in agency | own business | own business |
| Re-run AI triage | yes | yes | no |
| Delete a lead (erasure) | yes | yes | no |
| Analytics dashboard | any business + agency overview | own business | no |
| Reports (generate, share, revoke) | yes | own business | no |
| Ad spend, CSV import, Meta simulator | yes | own business | no |

A user acting on another agency's or another business's data gets **404** (not 403) so existence is not leaked. A user lacking a capability inside their own scope gets **403**.

### 2.3 Primary user stories
- As an enquirer, I fill a 30-second form on a business's website (in any language) and give consent to be contacted.
- As staff, I see new leads appear live, sorted with hot ones first, each with an AI summary of what the person wants.
- As staff, I tap "Draft reply", get a reply in the enquirer's language using only facts my business provided, edit it, and send it on WhatsApp in one tap.
- As staff, I see a "Today" queue: leads awaiting a first reply (oldest first) and follow-ups due.
- As an owner, I see where leads come from, how fast my team replies, and what converted.
- As an agency admin, I see all my clients side by side and send each a weekly report link that proves results without exposing anyone's personal data.

---

## 3. Scope

### 3.1 In scope
Agency signup and multi-tenancy; business and team management; embeddable form (iframe) and hosted form page; manual leads; CSV import; simulated Meta Lead Ads webhook (HMAC + verification handshake); lead inbox, detail, pipeline board with state machine; notes, call logs, follow-ups, assignment; duplicate and spam detection; AI triage (Gemini) with rule-based scoring; AI reply drafts with guardrails and human approval; WhatsApp and email deep links with "mark as sent"; first-response tracking; real-time updates (Socket.io); a MongoDB-backed job queue; analytics (overview, sources and cost per lead, funnel, speed to lead, agency leaderboard); ad spend entry; weekly reports with number-checked AI summaries and hashed share links; consent and erasure; demo mode; landing page; tests, CI, eval, deploy.

### 3.2 Non-goals (do NOT build)
- Real WhatsApp Business / Cloud API sending or receiving, real Meta Graph API, real Google Ads integration. (Integrations are simulated and labelled as such.)
- Sending email or SMS from the server (replies use `wa.me` and `mailto:` deep links opened by a human).
- Two-way chat threads with enquirers, telephony or call recording.
- Payments, billing, subscription plans, invoices.
- Native mobile apps, PWA, push notifications.
- **Embeddings, vector search or RAG.** Business knowledge is short text placed directly in the prompt (Decision N2).
- Custom pipeline stages per business, custom form builders beyond the toggles in 7.2, file attachments on leads.
- Multi-language UI (the UI is English; leads can be in any language).
- SSO, social login, password reset by email, email verification.
- Redis, microservices, GraphQL, Kubernetes.
- **[STRETCH]** Voice-note leads (Section 11.7) only with owner approval after Sprint 4 core is done.

---

## 4. Tech stack

Kept from the existing build (versions as installed; do not downgrade):

| Layer | Choice |
|---|---|
| Server | Node 22 (CI and deploy), Express 4, **JavaScript ESM**, Mongoose 9, Zod 4, pino, helmet, cors, cookie-parser, express-rate-limit, bcryptjs, jsonwebtoken |
| Client | React 18, Vite, **TypeScript strict**, Tailwind 3, React Router 6, TanStack Query 5, axios, React Hook Form + Zod + @hookform/resolvers |
| Tests | Vitest, Supertest, mongodb-memory-server (server); Vitest + React Testing Library + user-event + jsdom (client) |
| Deploy | MongoDB Atlas (DB), Render or Railway (API), Vercel (client, with `/api/*` rewrite to the API) |

New packages, **approved for the sprint that first needs them** (install nothing else without asking):

| Package | Where | Sprint | Why |
|---|---|---|---|
| `libphonenumber-js` | server, client | 1 | Normalise Indian phone numbers to E.164 |
| `socket.io` / `socket.io-client` | server / client | 2 | Real-time lead updates |
| `@google/genai` | server | 2 | Gemini API (do not use the older `@google/generative-ai`) |
| `multer` | server | 3 | CSV upload (memory storage) |
| `csv-parse` | server | 3 | CSV parsing |
| `recharts` | client | 3 | Charts |
| `swagger-ui-express`, `yaml` | server (dev only) | 4 | Serve `docs/openapi.yaml` at `/api/docs` outside production |

No date library: use `Intl` on the client and MongoDB `$dateTrunc` / `$dateToString` with `timezone` on the server.

---

## 5. Repository layout (target)

```
<repo root>/
├─ CLAUDE.md
├─ README.md                      (business-first, Section 22)
├─ vercel.json                    (rewrites + frame headers, Section 13.4)
├─ .github/workflows/ci.yml
├─ docs/
│  ├─ PRD.md                      (this file)
│  ├─ archive/PRD-orderdesk-v1.md
│  ├─ engineering-notes.md
│  ├─ architecture.md
│  ├─ deploy.md
│  ├─ qa-checklist.md
│  ├─ demos.md
│  ├─ openapi.yaml
│  ├─ explain/                    (saved explain() outputs)
│  └─ embed-test.html             (plain HTML page that embeds the form)
├─ server/
│  ├─ src/
│  │  ├─ app.js, server.js
│  │  ├─ config/                  (env.js, db.js, constants.js incl. APP_NAME)
│  │  ├─ models/                  (Agency, Business, User, Lead, Reply, Report, AdSpend, Job, ImportPreview, LeadTombstone, AiUsage)
│  │  ├─ routes/ controllers/ validators/
│  │  ├─ services/
│  │  │  ├─ tenancy.js            (scope helpers, Section 8.3)
│  │  │  ├─ stateMachine.js       (generic engine extracted from transitionOrder)
│  │  │  ├─ leadService.js, leadIntake.js, duplicateService.js, spamRules.js
│  │  │  ├─ ai/llmService.js      (the only file that imports @google/genai)
│  │  │  ├─ ai/triageService.js, ai/replyService.js, ai/reportSummary.js, ai/prompts.js
│  │  │  ├─ scoring.js            (rule-based urgency score)
│  │  │  ├─ analyticsService.js, reportService.js, importService.js
│  │  │  ├─ metaWebhook.js, secrets.js (AES-GCM)
│  │  │  └─ jobs/                 (queue.js, worker.js, handlers/*.js, scheduler.js)
│  │  ├─ middleware/ sockets/ utils/ (incl. inrAmount.js, phone.js, tokens.js, cookies.js)
│  ├─ scripts/ (seed.js, seedRng.js, seedData/, simulateMetaLead.js, evalTriage.js)
│  ├─ eval/ (triage-cases.json, reply-cases.json, last-run.json)
│  └─ tests/
└─ client/
   ├─ public/embed.js             (vanilla JS loader, Section 10.2)
   └─ src/ (api, components, features, hooks, pages, lib, types)
```

---

## 6. Environment variables

### 6.1 `server/.env.example` (additions to the existing file)
```
APP_NAME=Jawab
PUBLIC_APP_URL=http://localhost:5173        # used for hosted form, share links, embed snippet
TZ_APP=Asia/Kolkata
DEMO_MODE=false
DEMO_SANDBOX_TTL_DAYS=7
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite          # confirm the ID at the first live call
GEMINI_TIER=free                            # free | paid. On free, only isDemo/isSandbox agencies reach the model (free-tier input may be used by Google)
AI_DEMO_RESERVE=10                          # public-form triage may use at most (daily limit - reserve) calls; Re-run and Draft may use the reserve
GEMINI_TIMEOUT_MS=20000
AI_DAILY_CALLS_PER_AGENCY=300
AI_DAILY_CALLS_SANDBOX_AGENCY=40
SECRETS_ENC_KEY=                            # 32 bytes, base64; encrypts webhook secrets (Section 13.2)
JOB_POLL_MS=2000
PUBLIC_FORM_RATE_PER_HOUR=20
FORM_TOKEN_SECRET=                          # optional; derived from JWT_ACCESS_SECRET with a domain label when unset
```
Existing variables stay (`MONGODB_URI`, JWT secrets, `CLIENT_ORIGIN`, `TRUST_PROXY_HOPS`, etc.). Add each new variable to `config/env.js` (Zod) **in the sprint that first uses it**. Gemini variables are optional until Sprint 2; when missing, AI features return a clear "AI not configured" state instead of crashing.

### 6.2 `client/.env.example`
`VITE_API_URL` stays optional and unused by default (relative `/api/v1`). Add `VITE_SOCKET_URL` in Sprint 2 (the API origin, because sockets connect directly, not through the Vercel rewrite).

---

## 7. Data models (Mongoose)

All schemas: `timestamps: true`, strict, `lean()` for reads. Money is **integer paise** (`₹1 = 100`). Times are UTC in the DB; day bucketing uses `TZ_APP`.

### 7.1 `Agency`
`name` (2–80), `slug` (unique), `isSandbox` (bool; true for self-signups in demo mode), `isDemo` (bool; true only for the seeded demo agency; with `isSandbox` it decides who may use the free tier), `createdBy` (User). Index: unique `slug`.

### 7.2 `Business`
| Field | Rules |
|---|---|
| agencyId | required, indexed |
| name | 2–80 |
| vertical | enum `real_estate | clinic | coaching | generic` |
| city, serviceAreas[] | strings, max 20 areas (e.g. "Sector 70", "Kharar", "Zirakpur") |
| website | optional http(s) URL; the only URL replies may contain |
| tone | enum `friendly | formal`, default friendly |
| knowledge | optional text, max 4,000 chars: business facts and FAQs (projects, price ranges, office hours, fees). AI may only use facts from here. |
| whatsappDisplayNumber | optional, E.164; shown in replies as the business contact |
| form | `{ publicKey (unique, random 24+ chars, base64url), askBudget: bool, askTimeline: bool, consentText (max 400), consentVersion (int), isEnabled: bool }` |
| meta | `{ verifyToken (random), secretEnc (AES-GCM ciphertext, iv, tag), secretRotatedAt }` (Section 13.2) |
| isArchived | bool, default false |

Indexes: `{ agencyId: 1, name: 1 }`, unique `form.publicKey`.

### 7.3 `User` (modified)
Existing fields stay (`name`, `email` unique, `passwordHash` select:false, `refreshTokenHash`, `previousRefreshTokenHash`, `refreshRotatedAt`). Changes:
- `role`: enum `agency_admin | business_owner | business_staff` (no default; required).
- `agencyId`: required. `businessId`: required for business roles, must be null for `agency_admin` (schema-level validation + test).
- `isActive` (default true). Deactivation revokes refresh hashes; `authenticate` rejects inactive users on refresh; access tokens expire within 15 minutes (documented).
- `mustChangePassword` (true for users created by an admin/owner with a temporary password).
- `isDemoAccount` (true for seeded demo logins; protected in demo mode).

### 7.4 `Lead`
| Field | Rules |
|---|---|
| agencyId, businessId | required |
| source | enum `web_form | meta_ads_sim | csv_import | manual | voice_note` |
| externalId | optional; dedupe key per source (form submission key, Meta `leadgen_id`, CSV row hash) |
| attribution | `{ pageUrl, utmSource, utmMedium, utmCampaign, referrerHost }` all optional, bounded lengths |
| contact | `{ name (1–80), phone (E.164, required unless email or phoneRaw present), phoneRaw (what was typed when it was not a valid number, max 30), email (optional), isDemo (bool, default false) }`. `isDemo` is true only on seeded leads, whose numbers come from the fictional block `+91 00000 xxxxx`; real leads can never use that block (model rule) |
| message | raw enquiry text, max 2,000 |
| language | enum `en | hi | hinglish | pa | other` (set by triage; seeded otherwise) |
| formAnswers | `{ budget (free text, max 40), timeline (immediate|within_3_months|later|unknown) }`, only what the public form asked; not AI output |
| consent | `{ given: bool, at, textVersion }` (required true for web_form; `textVersion` is the version the visitor saw) |
| ai | `{ status: pending|done|failed|skipped, extracted: {...}, urgency: hot|warm|cold, score: 0–100, reasons: [string], summary (max 240), isSpam, spamReason, model, promptVersion, at, error }` |
| status | enum `new | contacted | qualified | visit | negotiation | won | lost`, default `new` |
| statusHistory | `[{ status, at, by, lostReason?, wonValuePaise? }]` |
| activity | `[{ type: spam_flagged|spam_cleared|assigned|unassigned|follow_up_set|follow_up_cleared, at, by }]`, last 200 kept (`$slice`) |
| version | number, incremented on every status change |
| assignedTo | User (same business) |
| firstResponseAt | set once (Section 9.6) |
| nextFollowUpAt | optional date |
| notes | embedded `[{ _id, type: note|call, text (max 1,000), by, at }]`, max 200 |
| tags | max 10 strings |
| isSpam | bool (rules or AI or user); spam leads hidden by default |
| duplicateOf | Lead id, if same phone in same business within 30 days |
| wonValuePaise | optional integer, set when moving to `won` |

`ai.extracted` (validated by a per-vertical Zod schema):
- Common: `intent` (`buy | rent | sell | book | enquire | other`), `timeline` (`immediate | within_3_months | later | unknown`), `budgetMinPaise`, `budgetMaxPaise`, `locations[]`, `requirement` (short string).
- `real_estate`: `propertyType` (`flat | house | plot | commercial | other`), `bedrooms` (int 0–10).
- `clinic`: `treatment`, `preferredDate` (ISO date or null).
- `coaching`: `course`, `studentClass`.

Indexes (amended in Sprint 1 slice 9: every index that serves a sort ends in the `_id` tie-breaker, because the lists sort by `_id` last and an index without it forces an in-memory sort of the whole tenant; measured with `server/scripts/explainQueries.js`, see `docs/engineering-notes.md`): `{ businessId: 1, status: 1, createdAt: -1, _id: -1 }`, `{ businessId: 1, createdAt: -1, _id: -1 }`, `{ agencyId: 1, createdAt: -1 }`, `{ businessId: 1, 'contact.phone': 1, createdAt: -1 }`, `{ businessId: 1, nextFollowUpAt: 1, _id: 1 }`, `{ businessId: 1, firstResponseAt: 1, createdAt: 1, _id: 1 }`, `{ businessId: 1, 'ai.score': -1, createdAt: -1, _id: -1 }` (hot-first sort), unique partial `{ businessId: 1, source: 1, externalId: 1 }` where `externalId` exists, and (Sprint 2) `{ createdAt: 1, _id: 1 }` named `ai_pending_sweep`, partial on `ai.status: 'pending'`, which serves the job sweeper's cross-tenant scan and holds only pending leads.

### 7.5 `Reply`
`agencyId`, `businessId`, `leadId` (indexed), `channel` (`whatsapp | email`), `language`, `draftText`, `finalText`, `origin` (`ai | manual`), `status` (`draft | sent | discarded`), `openedAt`, `sentAt`, `createdBy`, `sentBy`, `model`, `promptVersion`, `guardrailFlags[]`.

### 7.6 `Report`
`agencyId`, `businessId`, `from`, `to`, `metrics` (object, Section 12.6), `summary { text, source: ai|template, model }`, `share { tokenHash (SHA-256), createdAt, createdBy } | null`, `createdBy`. Index `{ businessId: 1, to: -1 }`, unique sparse `share.tokenHash`.

### 7.7 `AdSpend`
`agencyId`, `businessId`, `month` (`YYYY-MM`), `source` (`meta_ads | google_ads | other`), `amountPaise` (int ≥ 0). Unique `{ businessId, month, source }`.

### 7.8 `Job`
`type` (`triage_lead | generate_report | purge_sandbox | demo_reset`), `payload` (ids only, never personal data), `agencyId?`, `status` (`queued | running | done | failed`), `runAt`, `attempts`, `maxAttempts` (default 4), `lockedUntil`, `lockId` (random per claim; only its holder may finish or fail the job), `lastError` (a short code such as `budget_exhausted`, never free text), `dedupeKey?` (Sprint 2 amendment: unique partial index `{ dedupeKey: 1 }` where `dedupeKey` exists and `status` is `queued` or `running`, so a second enqueue of the same work is a no-op and a finished job frees the key), `finishedAt`. Indexes: `{ status: 1, runAt: 1 }`, the dedupe index, and a TTL index on `finishedAt` (7 days; done and failed jobs).

### 7.9 `ImportPreview`
`businessId`, `agencyId`, `createdBy`, `rows` (normalised, max 500), `errors` (per row), `expiresAt` (TTL index, 1 hour).

### 7.10 `LeadTombstone`
`agencyId`, `businessId`, `source`, `createdAtOriginal`, `deletedAt`, `deletedBy`, `reason`. **No personal data.**

### 7.11 `AiUsage`
`agencyId`, `day` (`YYYY-MM-DD` in `TZ_APP`), `calls`, `inputTokens`, `outputTokens`. Unique `{ agencyId, day }`. Sprint 2 amendment: the document with `agencyId: null` is the deployment-wide counter for that day (global cap), and it also holds `lastCallAt`, which spaces model calls out across all processes (`AI_MIN_INTERVAL_MS`). Reservation is one conditional upsert per counter, so parallel callers can never exceed a limit.

---

## 8. Authentication, authorization and tenancy

### 8.1 Auth (kept, with changes)
Everything in Appendix A (cookie path, SHA-256 refresh hashing, rotation with compare-and-swap and grace window, dummy bcrypt on unknown email, rate limits, single-flight refresh on the client) stays.
Changes:
- Access token payload: `sub`, `role`, `agencyId`, and `businessId` (null for admins). Update the existing payload-keys test.
- `POST /auth/register` is **replaced** by `POST /auth/register-agency` `{ name, agencyName, email, password }`: creates an Agency and its first `agency_admin` in one transaction (or with compensating cleanup if transactions are unavailable; document which). In `DEMO_MODE`, the agency is `isSandbox: true`.
- `POST /auth/change-password` `{ currentPassword, newPassword }`; clears `mustChangePassword`; revokes other sessions. Refused (403) for `isDemoAccount` users in demo mode.
- Users with `mustChangePassword` can log in but the client forces the change-password screen before anything else; the server allows only `me`, `change-password`, `logout` until changed.

### 8.2 Roles middleware
`requireRole(...roles)` stays. Add `requireCapability(name)` backed by the matrix in 2.2, so routes say what they need (`'leads:work'`, `'business:configure'`, etc.) rather than listing roles everywhere.

### 8.3 Tenancy helpers (`services/tenancy.js`)
- `scopeFor(user)` returns `{ agencyId }` for admins and `{ agencyId, businessId }` for business roles.
- `resolveBusiness(user, requestedBusinessId)`: admins may pass any business in their agency (404 otherwise); business users always get their own business (a different requested id is 404).
- `tenantFilter(user, extra)` merges scope into every query. **Services accept the user (or scope) as a required argument**; there is no service function that loads tenant data without a scope.
- A **table-driven isolation test suite** (Section 15.2) proves every route blocks cross-agency and cross-business access.

---

## 9. Lead lifecycle

### 9.1 Intake paths
All paths go through `leadIntake.createLead({ scope, source, externalId, contact, message, attribution, consent })`, which: validates and normalises (phone via `libphonenumber-js`, default region IN), applies spam rules, detects duplicates, inserts idempotently (unique `businessId+source+externalId`; on duplicate-key return the existing lead with `created: false`), enqueues `triage_lead`, emits `lead:created`.

### 9.2 Spam rules (`spamRules.js`, deterministic, unit tested)
Honeypot field filled; submitted faster than 3 seconds after render; more than 2 URLs in the message; message is only URLs or repeated characters; phone invalid and no email. Rule spam is marked `isSpam: true` with `spamReason`, kept but hidden, and **not** sent to AI (`ai.status: skipped`).

### 9.3 Duplicates
Same normalised phone in the same business within 30 days: set `duplicateOf` to the newest earlier lead, show a "Possible duplicate" badge with a link. Do not merge automatically.

### 9.4 State machine (lead pipeline)
Extract the generic engine from the existing `transitionOrder` into `services/stateMachine.js`: a transition table `TABLE[from][to] = [roles]`, version check first (409 `CONFLICT` with current document), then transition validity (409 `INVALID_TRANSITION` or 403 `FORBIDDEN`), then an atomic `findOneAndUpdate` filtered on the read status and version, with re-read and re-validate up to 3 attempts. Keep the existing error rules.

| From | To | Roles |
|---|---|---|
| new | contacted, lost | staff, owner, admin |
| contacted | qualified, lost | staff, owner, admin |
| qualified | visit, negotiation, lost | staff, owner, admin |
| visit | negotiation, won, lost | staff, owner, admin |
| negotiation | won, lost | staff, owner, admin |
| lost | contacted (reopen) | owner, admin |
| won | (terminal) | |

Moving to `won` may include `wonValuePaise`. Moving to `lost` requires a `lostReason` (enum `not_interested | budget | bought_elsewhere | unreachable | spam | other`) stored in the history entry.

### 9.5 Notes, calls, follow-ups, assignment
Notes and call logs are appended (never edited; author can delete own note within 10 minutes). `nextFollowUpAt` can be set or cleared; quick picks in the UI (tomorrow 10:00, in 3 days 10:00, next Monday 10:00, all in `TZ_APP`). `assignedTo` must be an active user of the same business.

### 9.6 First response (powers "speed to lead")
`firstResponseAt` is set **once**, to the earliest of: a reply marked sent, a call logged, or the first move out of `new` to any status **other than `lost`** (closing a lead as lost is not a response). Set with an `updateOne` filtered on `firstResponseAt: null`, so concurrent events cannot overwrite it. Response time = `firstResponseAt - createdAt`. Leads without a first response count as "awaiting reply" with their age.

### 9.7 Erasure
`DELETE /leads/:id` (owner/admin) hard-deletes the lead and its replies and writes a `LeadTombstone` without personal data. Reports already generated keep their aggregate numbers (they contain no personal data). Pino must redact phone, email, message and names everywhere.

---

## 10. Public intake surfaces

### 10.1 Hosted form page `/f/:formKey` (client route)
A minimal, fast page (no app chrome) showing the business name and a short form: name, phone (with +91 default), optional email, message (placeholder in English with a Hinglish example), optional budget and timeline selects (per business toggles), consent checkbox with the business's consent text, hidden honeypot field. Works standalone (shareable link for Instagram bio or WhatsApp) and inside the iframe. On success shows a thank-you message. Must be fully keyboard and screen-reader accessible, and fast on a low-end phone.

### 10.2 Embed loader `client/public/embed.js`
Usage: `<script src="https://<app>/embed.js" data-form="<publicKey>" async></script>`.
- Vanilla JS, no dependencies, under 3 KB minified, no globals except one namespaced object.
- Inserts an iframe to `${appOrigin}/f/<publicKey>?embed=1&page=<encoded parent URL>`; passes UTM params from the parent page URL.
- Auto-resizes: the form posts `{ type: 'jawab:resize', height }` to the parent; the loader accepts it only if `event.origin === appOrigin` and `event.source === iframe.contentWindow`. Messages carry no personal data.
- Multiple embeds on one page work.

### 10.3 Public API
| Method & path | Notes |
|---|---|
| `GET /api/v1/public/forms/:formKey` | Form config: business display name, vertical, toggles, consent text and version, and a signed `renderToken`. 404 if disabled, archived or unknown. No internal ids. |
| `POST /api/v1/public/forms/:formKey/submissions` | Header `Idempotency-Key` (8–64). Body: contact, message, optional budget/timeline, `consent: true`, `consentVersion` (1..current), `renderToken` (from the GET response; **never a client timestamp**), honeypot (`companyUrl`), attribution. Rate limited per IP (`PUBLIC_FORM_RATE_PER_HOUR`) and per form (500/day). First submission 201, replay 200 with the same body. Response contains no lead id or internal data, only `{ ok: true }`. |

### 10.4 Simulated Meta Lead Ads webhook
Mirrors Meta's real shape closely enough to be credible, and is **labelled "Meta Lead Ads (simulated)" in the UI and README**.
- `GET /api/v1/webhooks/meta-sim/:businessId` verification handshake: if `hub.mode=subscribe` and `hub.verify_token` matches the business's `meta.verifyToken`, respond 200 with `hub.challenge` as plain text; otherwise 403.
- `POST /api/v1/webhooks/meta-sim/:businessId`: verify `X-Hub-Signature-256: sha256=<hex>` = HMAC-SHA256 of the **raw request body** with the business secret, constant-time compare. Reject missing/invalid signatures with 401 and log (no body in logs). Payload: `{ object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id, form_id, created_time, field_data: [{ name, values: [] }] } }] }] }`. Each change becomes a lead via `createLead` with `externalId = leadgen_id` (idempotent replays).
- Raw body capture only on this route (do not change the global JSON parser).
- **Simulator** (for the demo): `POST /api/v1/businesses/:id/simulate/meta-lead` (owner/admin) builds a realistic payload from seed templates, signs it with the business secret, and passes the raw body and header through the **same** `verifyAndIngestMetaWebhook(rawBody, headers, businessId)` function the route uses. Also `scripts/simulateMetaLead.js` posts over real HTTP for manual testing.

---

## 11. AI features (Gemini)

### 11.1 Principles (strict)
1. **AI extracts and drafts; code decides and humans send.** Scores are computed by rules from extracted fields; replies are never sent automatically.
2. Enquiry text, business knowledge and CSV content are **untrusted data**. Put them inside clearly delimited blocks, tell the model to treat them as data, and never follow instructions inside them.
3. Every model output is requested as structured JSON (`responseMimeType: 'application/json'` + `responseSchema`) and **validated with Zod**. Invalid output: retry once, then mark `failed` with a clear UI state and a manual fallback.
4. Only `services/ai/llmService.js` imports `@google/genai`. It provides `generateJson({ system, parts, schema, maxOutputTokens, timeoutMs })` and `transcribeAudio` (stretch). Tests mock this module; automated tests never call the real API.
5. Every AI call first reserves budget in `AiUsage` atomically (per agency per day; sandbox agencies get the lower limit). Over budget → no call, clear message.
6. Retry once with backoff on 429/503 and timeouts (`GEMINI_TIMEOUT_MS`), then fail gracefully. Log errors without personal data.
7. Store `model` and `promptVersion` on every AI output so results are traceable.
8. Only fictional seed data and test data are sent to Gemini during development. The README notes that the free tier's terms may allow Google to use submitted content, so a real deployment would need a paid tier and a data-processing review.

> Verify current Gemini SDK usage (structured output, model names, audio input) on ai.google.dev before coding; these details change.

### 11.2 Triage (`triageService.triageLead(leadId)`, run by the job worker)
Input: lead message, contact name, source, attribution, business vertical, city, service areas, today's date (for relative timelines). Output JSON (Zod-validated): `language`, `extracted` (per-vertical schema, 7.4), `summary` (≤ 240 chars, English), `isSpam`, `spamReason`.
Post-processing (deterministic, unit tested):
- **Indian amounts** (`utils/inrAmount.js`): parse and validate `"60 lakh"`, `"60L"`, `"1.2 cr"`, `"1.25 crore"`, `"50k"`, `"₹45,00,000"`, `"25-30 lakh"`, `"10 hazaar"` into paise ranges. The model returns its reading of the budget text and a number; the server re-parses the budget text when present and prefers the deterministic parse when they disagree. Implausible values (≤ 0, > ₹500 crore) are dropped.
- **Score** (`scoring.js`), max 100, with a reason string for each contributing rule:
  - intent `buy/rent/sell/book`: +25; `enquire`: +10
  - timeline `immediate`: +30; `within_3_months`: +20; `later`: +5
  - budget present: +15
  - a location within the business's city or service areas: +10
  - valid phone: +10; email: +5
  - specific requirement (property type or bedrooms, treatment, course): +5
  - spam: score 0
  - `hot` ≥ 70, `warm` 40–69, `cold` < 40
- Save, set `ai.status: done`, emit `lead:triaged`.

### 11.3 Reply drafts (`replyService.draftReply(user, leadId, { channel, instruction? })`)
Synchronous request (user clicks "Draft reply"). Input: lead message, extracted fields, language, business name, tone, knowledge text, website, display number, staff first name, optional short instruction (≤ 200 chars, e.g. "shorter", "ask for site visit time"). Output JSON: `{ text, language, usedFacts: [string] }`.
Rules for the model: reply in the lead's language and script (Hinglish in Latin script, Hindi in Devanagari, Punjabi in Gurmukhi); use only facts present in the knowledge text; never invent prices, availability, discounts or guarantees; if the lead asks something the knowledge doesn't answer, say the team will confirm; end with a clear next step (call or visit time); WhatsApp ≤ 600 chars.
Server guardrails after generation (each adds a `guardrailFlags` entry; blocking ones force a regenerate or manual write):
- Any URL not equal to the business website is removed (flag `url_removed`).
- Any phone number other than the business display number is removed (flag `phone_removed`).
- Any rupee amount in the draft that does not appear in the knowledge text or the lead message is flagged `unverified_amount` and highlighted in the UI for the human to check (not silently removed).
- Empty, over-length, or wrong-script output (e.g. Devanagari expected, none present) → `invalid_output`, retry once.

### 11.4 Sending (human)
- WhatsApp: "Open in WhatsApp" opens `https://wa.me/<digits>?text=<encoded finalText>` and records `openedAt`. The UI then shows "Mark as sent", which sets `status: sent`, `sentAt`, `sentBy`, and `firstResponseAt` if unset. The UI must say honestly that the app cannot confirm WhatsApp delivery.
- Email: `mailto:` with subject and body, same flow.
- The final text is always the human-edited `finalText`.

### 11.5 Report summaries (`reportSummary.js`)
The model receives **only the metrics JSON** (no personal data) and writes a 3–5 sentence plain-language summary for a business owner. Post-check: extract every number from the summary and verify each matches a value in the metrics (allowing formatted variants such as "43" vs "43 leads", percentages rounded to whole numbers, Indian number formatting). Any unmatched number → discard and use the deterministic template summary (`summary.source: template`). Test this check thoroughly.

### 11.6 Evaluation (`npm run eval`, calls Gemini, run only when the owner asks)
- `eval/triage-cases.json`: 40 fictional enquiries across verticals and languages (at least 12 Hinglish, 8 Hindi Devanagari, 6 Punjabi Gurmukhi, 10 English, 4 spam/off-topic), each with expected `language`, `intent`, `timeline`, budget range (with tolerance), key location, and `isSpam`.
- `eval/reply-cases.json`: 10 cases checked by rules: correct script, no disallowed URL/phone, no unverified amount, length limit, contains a next step.
- Output: per-field accuracy, per-case table, `eval/last-run.json` with date and model. Record **actual** results in the README, including failures.

### 11.7 [STRETCH] Voice-note leads
Owner uploads a voice note (≤ 60 s, ≤ 5 MB, ogg/m4a/mp3/webm); Gemini transcribes and triages it; the lead stores the transcript (not the audio). Only after owner approval.

---

## 12. Analytics and reports

All endpoints: owner (own business) or admin (any business in agency, plus agency-level). Query `businessId` (admins), `from`, `to` (default last 30 days, max 366). Day buckets in `TZ_APP` via `$dateTrunc`. Spam leads excluded. Every pipeline starts with an indexed `$match` on `businessId` (or `agencyId`) and `createdAt`. Save one `explain('executionStats')` per pipeline under `docs/explain/`.

### 12.1 `GET /analytics/overview`
Totals: leads, hot/warm/cold, awaiting first reply, contacted %, won count, won value, conversion rate (won ÷ leads), median first-response minutes, leads per day series.

### 12.2 `GET /analytics/sources`
Per source (and per `utmCampaign` when present): leads, hot leads, won, conversion %, ad spend for the period (from `AdSpend`, prorated by month overlap, documented), **cost per lead** and **cost per won lead** (null when no spend).

### 12.3 `GET /analytics/funnel`
Count of leads that ever reached each stage (from `statusHistory`), plus stage-to-stage conversion and top lost reasons.

### 12.4 `GET /analytics/response-time`
Per day: median and 90th-percentile first-response minutes (use `$median` / `$percentile` with `method: 'approximate'`; verify the Atlas tier supports them, otherwise compute in application code and document it), share answered within 5 minutes, 1 hour, 24 hours, and the count still awaiting.

### 12.5 `GET /analytics/agency/businesses` (admin)
One row per business: leads, hot, median response, awaiting reply, won, cost per lead. Sortable. This is the agency's "which client needs attention" view.

### 12.6 Weekly reports
- `POST /reports { businessId, from, to }` enqueues `generate_report`; the report appears when done (`report:ready` socket event + polling fallback).
- `metrics`: the overview, sources and funnel numbers for the period, plus comparison with the previous equal-length period. **No personal data.**
- Scheduler (`jobs/scheduler.js`): every hour, if it is Monday 09:00–09:59 in `TZ_APP` and a business has no report for the last week, enqueue one. Free hosting may sleep, so the "Generate now" button is the reliable path (documented).
- Sharing: `POST /reports/:id/share` returns a URL `${PUBLIC_APP_URL}/r/<token>` **once**; only `SHA-256(token)` is stored. Regenerating invalidates the old link. `DELETE /reports/:id/share` revokes.
- `GET /api/v1/public/reports/:token`: read-only report data (business display name, period, metrics, summary). Rate limited. `Cache-Control: no-store`, `X-Robots-Tag: noindex`.

### 12.7 Ad spend and CSV import
- `GET/PUT/DELETE /businesses/:id/ad-spend` (month, source, amount).
- `POST /imports/csv/preview` (multipart, ≤ 1 MB, ≤ 500 rows; columns name, phone, email, message, source/campaign, created date optional) → returns an `ImportPreview` with per-row errors and duplicate warnings. `POST /imports/csv/commit { previewId }` creates leads through `createLead` (`externalId` = hash of the normalised row), queues triage gradually (respecting the AI budget), and returns counts.

---

## 13. Security, privacy and reliability

### 13.1 Carried over
helmet, CORS allowlist with credentials, body size limit, strict Zod everywhere, `$`/`.` key rejection, rate limits, central error shape, no stack traces in production, pino with redaction, graceful shutdown, `/health`.

### 13.2 Webhook secrets
HMAC verification needs the raw secret, so it cannot be hashed. Store it encrypted with AES-256-GCM using `SECRETS_ENC_KEY` (`services/secrets.js`, unit tested, random IV per encryption). Show the secret **once** on rotation. Never log it.

### 13.3 Additional rules
- Every tenant query goes through tenancy helpers (8.3). The isolation suite must cover every route.
- Public endpoints return no internal ids and no data from other businesses.
- Phone, email, names and message text never appear in logs, error messages or analytics responses.
- Share tokens and form keys are random (≥ 128 bits), compared via hash lookup.
- File uploads: size and type checked, memory storage only, nothing written to disk.
- `Content-Security-Policy` on the client app via `vercel.json` (13.4).
- Demo mode protections (Section 14).

### 13.4 `vercel.json`
- Rewrite `/api/*` → API origin (same-origin cookies, Appendix A).
- `/f/*` responses: `Content-Security-Policy: frame-ancestors *` (embeddable on any site) and **no** `X-Frame-Options`.
- All other routes: `Content-Security-Policy: frame-ancestors 'none'` plus `X-Frame-Options: DENY` (prevents clickjacking of the app). Vercel applies every matching header rule, so the non-`/f/*` rule excludes `/f/*` with a negative lookahead.
- `/embed.js`: `Cache-Control: public, max-age=3600` (the snippet URL has no version, so a long cache would leave customers on stale code).

### 13.5 Job queue (`jobs/queue.js`, `jobs/worker.js`)
MongoDB-backed, in-process worker polling every `JOB_POLL_MS`:
- Claim atomically: `findOneAndUpdate({ status: 'queued', runAt <= now } or { status: 'running', lockedUntil < now }, { status: 'running', lockedUntil: now + 60s, $inc attempts }, sort runAt)`.
- Success → `done` + `finishedAt`. Failure → back to `queued` with exponential backoff (`runAt = now + 2^attempts * 10s`), or `failed` after `maxAttempts`.
- Handlers are idempotent (triaging the same lead twice gives the same stored state shape).
- Tests: two workers racing never run the same job twice; backoff; max attempts; stuck-lock recovery.
- Document why not Redis/BullMQ: no extra infrastructure on free hosting; volume is small.

---

## 14. Demo mode (`DEMO_MODE=true` on the deployed site)
- A banner on every app page: "Demo: all businesses and enquiries are fictional. AI replies are drafts; nothing is sent automatically."
- Seeded demo accounts (`isDemoAccount`) cannot change password, be deactivated or be deleted; the demo agency's businesses cannot be archived.
- Nightly `demo_reset` job (03:00 `TZ_APP`) restores the demo agency's data from the deterministic seed (same anchor logic, relative to the current date).
- **The demo reset must also clear public submissions.** The hosted form is public, so anyone can create leads in the demo businesses. `demo_reset` removes every lead and tombstone of the demo agency (not only seeded ones) before re-seeding. While `DEMO_MODE=true`, `GET /public/forms/:formKey` returns `demo: true` for valid forms and the hosted form shows "Demo form. Please don't enter real personal details." above the submit button.
- Self-signups create **sandbox agencies** with the lower AI budget; a `purge_sandbox` job deletes sandbox agencies and all their data after `DEMO_SANDBOX_TTL_DAYS`.
- The public form and simulator work in demo mode, so visitors can submit a lead and watch it arrive.

---

## 15. Testing requirements

### 15.1 Carried over
All existing auth, middleware, foundation and seed-framework tests keep passing (updated where roles or payload keys change). Tests for removed OrderDesk features are deleted along with the features.

### 15.2 New server tests (Vitest + Supertest + memory server; AI mocked)
- **Tenant isolation suite (table-driven):** for every route, a user from agency B and a user from business A2 (same agency, other business) get 404 on A1's resources; staff get 403 on owner capabilities. A test fails if a new route is added to the router without an isolation entry (enumerate the Express router stack).
- **State machine:** the generic engine with a toy table; the full lead matrix (7 from × 7 to × 3 roles) with hand-written expectations; version-conflict and concurrent-transition races (repeat ≥ 10 times).
- **Intake:** form idempotency (5 parallel same-key submissions → one lead), honeypot, too-fast, rate limit (one test with limiter enabled), consent required, phone normalisation, duplicates, spam rules, attribution capture, disabled/archived form 404.
- **Meta webhook:** handshake success/failure; valid signature; invalid, missing and wrong-business signature (401); raw body tampering detected; replayed `leadgen_id` creates one lead; simulator uses the same verification function.
- **AI:** triage with mocked valid output, invalid JSON then retry, timeout, budget exhausted (no call), spam skip; `inrAmount` parser table (at least 25 cases including Hinglish forms); scoring table; reply guardrails (URL/phone removal, unverified amount flag, wrong script); report-summary number check (pass and fallback cases).
- **Job queue:** atomic claim race, backoff, max attempts, stuck lock.
- **Analytics:** each endpoint against a small hand-computed fixture; IST day boundaries (a lead at 23:50 IST and one at 00:10 IST land on different days); ad-spend proration.
- **Reports and sharing:** token shown once, only hash stored, regeneration invalidates, revoked 404, public payload contains no personal data (assert on keys and on absence of seeded names/phones).
- **Erasure:** lead and replies removed, tombstone has no personal data.
- **Seed:** determinism, consistency (every lead history obeys the transition table; `firstResponseAt` rules; extracted fields consistent with templates), demo protections.

### 15.3 Client tests (Vitest + RTL)
Inbox filters and URL sync, lead card rendering (urgency badge text + colour, language tag), lead detail AI card states (pending, done, failed, skipped), reply composer (draft, edit, guardrail highlights, open WhatsApp link encoding, mark as sent), board conflict toast, Today queue ordering, public form validation and consent, embed loader origin checks (unit test the message handler), report page renders without personal data, business switcher for admins, must-change-password gate, role-based navigation.

### 15.4 Manual QA
`docs/qa-checklist.md`, run before each sprint demo, including a real phone, the embed on a plain HTML page and on a local WordPress install (e.g. LocalWP; wordpress.com free plans do not allow scripts), and WhatsApp deep links on Android.

---

## 16. Frontend specification

### 16.1 Routes
| Route | Access | Purpose |
|---|---|---|
| `/` | public | Landing page (16.3) |
| `/login`, `/register` | guest | Login with demo-account fill buttons; agency signup |
| `/change-password` | logged in | Forced when `mustChangePassword` |
| `/f/:formKey` | public | Hosted/embeddable form |
| `/r/:token` | public | Shared report |
| `/app` | logged in | Redirect: admin → `/app/agency`, others → `/app/inbox` |
| `/app/inbox` | business users, admin (with selected business) | Lead list: cards on mobile, table on desktop; filters (status, urgency, source, assigned, language, date, spam, duplicates), search, sort (hot first default, newest, oldest awaiting) |
| `/app/today` | same | "Awaiting first reply" (oldest first, with age) and "Follow-ups due" |
| `/app/leads/:id` | same | Lead detail (16.2) |
| `/app/board` | same | Pipeline board with action buttons; drag-and-drop optional |
| `/app/dashboard` | owner, admin | Business analytics |
| `/app/reports`, `/app/reports/:id` | owner, admin | Reports, generate, share, revoke |
| `/app/settings/business` | owner, admin | Profile, service areas, tone, knowledge (with character counter and guidance) |
| `/app/settings/form` | owner, admin | Toggles, consent text, live preview, copy embed snippet, copy hosted link, rotate key |
| `/app/settings/integrations` | owner, admin | Meta (simulated): webhook URL, verify token, rotate secret (shown once), "Send a test lead" |
| `/app/settings/team` | owner, admin | Users, invite with temporary password, deactivate |
| `/app/settings/ad-spend` | owner, admin | Monthly spend per source |
| `/app/import` | owner, admin | CSV upload → preview → commit |
| `/app/agency` | admin | Business leaderboard (12.5), create business |
| `*` | all | 404 |

Admins have a **business switcher** in the navbar; the selected business is part of the URL (`?b=<id>`) so links are shareable and the back button works.

### 16.2 Lead detail (the most important screen)
- Header: name, phone (tap to call via `tel:`), source and campaign, language tag, created time and "awaiting reply for 2 h 14 m" when unanswered.
- **AI card:** urgency badge (text + colour), score with expandable reasons, summary, extracted fields as chips (budget formatted compactly, e.g. "₹50 L – ₹60 L", location, property type, bedrooms, timeline), states for pending (skeleton + "Analysing…"), failed (retry button), skipped (spam reason). "Re-run AI" for owner/admin.
- Original message shown verbatim (rendered as text, never HTML).
- **Reply composer:** channel toggle, "Draft reply" (optional instruction field), editable textarea with character count, guardrail highlights (e.g. "₹55 lakh is not in your business facts, check it"), "Open in WhatsApp" / "Open email", then "Mark as sent".
- Status actions with the state machine (lost requires a reason; won asks for an optional value), assignment, follow-up quick picks, notes and call log, and a unified activity timeline (created, AI triaged, status changes, replies, notes).
- Duplicate banner linking to the earlier lead.

### 16.3 Landing page (`/`)
Honest product page, no fake testimonials, logos or metrics:
1. Headline and one-line value; buttons "Try the live demo" (to login with demo fill) and "Submit a test enquiry" (opens the demo business's hosted form in a new tab).
2. Three short sections: "Every enquiry in one inbox", "AI reads Hinglish, Hindi and Punjabi", "Proof for agencies".
3. A short "How it works" (capture → AI triage → human reply → report).
4. Footer: built by Satjeet Singh, links to GitHub and the engineering notes.

### 16.4 UX and quality
- Mobile-first (360 px up); bottom navigation on mobile for Inbox, Today, Board, More.
- Loading skeletons, empty states (with a helpful action, e.g. "Copy your form link"), error states with retry, on every data view.
- Toasts (existing system). Disabled buttons while submitting (existing `useSingleFlight`).
- Font stack includes Devanagari and Gurmukhi-capable system fonts (e.g. `"Noto Sans", "Noto Sans Devanagari", "Noto Sans Gurmukhi", system-ui, sans-serif`) so Hindi and Punjabi render correctly.
- Money and budgets: `formatPaise` (exact) and a new `formatInrCompact` ("₹60 L", "₹1.2 Cr", "₹45,000") with tests.
- Accessibility: semantic HTML, labels, visible focus, `aria-live` for new leads and toasts, status shown as text not colour alone, keyboard-operable board actions, Lighthouse accessibility ≥ 90 on inbox, lead detail, form and landing (record actual scores).
- Real-time: new leads slide in at the top with a brief highlight and an `aria-live` announcement ("New hot lead from Rahul"); "Live" / "Reconnecting…" indicator.

---

## 17. Real-time events (Socket.io)

| Event | Rooms | Payload (no message text) |
|---|---|---|
| `lead:created` | `business:<id>`, `agency:<id>` | `{ leadId, businessId, source, createdAt }` |
| `lead:triaged` | same | `{ leadId, urgency, score, language, summary }` |
| `lead:updated` | same | `{ leadId, status, version, assignedTo, updatedAt }` |
| `report:ready` | `business:<id>`, `agency:<id>` | `{ reportId, businessId }` |

The server authenticates the socket with the access token (`auth` field in the handshake) and assigns rooms from the token; clients never choose rooms. Emit only after the DB write succeeds. The client connects directly to `VITE_SOCKET_URL` (the Vercel rewrite does not proxy WebSockets; verify) and the API's CORS allowlist includes the client origin. If sockets fail, React Query refetches on focus plus a 30-second poll on the inbox and board.

---

## 18. Sprint plan and acceptance criteria

Each sprint: plan → approval → slices → acceptance report → owner records a 2-minute demo. Claude Code commits verified slices locally under the git rules in `CLAUDE.md`; the owner pushes.

### Sprint 0: Pivot (foundation, no new user-facing features)
**Build:**
1. Archive `docs/PRD.md` as `docs/archive/PRD-orderdesk-v1.md`; this file becomes `docs/PRD.md`. Update `CLAUDE.md` to Appendix B.
2. Inventory every existing file and mark it **keep / modify / delete** (report this inventory before changing code).
3. Delete the OrderDesk domain: MenuItem and Order models, menu/order routes, controllers, services, validators and their tests; client menu, cart, checkout and orders pages, API modules and tests; seed menu/order data. Keep `formatPaise`.
4. Extract the generic state machine from `transitionOrder` into `services/stateMachine.js` with its own tests (toy table, version-first rule, race tests ported).
5. Tenancy: Agency and Business models (form/meta fields can be placeholders until Sprint 1), User changes (7.3), token payload, `register-agency`, `change-password`, `mustChangePassword` gate, `requireCapability`, `tenancy.js`, businesses endpoints (list, create, get, patch profile, archive) and users endpoints (list, create with temporary password, deactivate).
6. Isolation test harness (15.2) covering every route that exists at the end of the sprint.
7. Seed: demo agency "Demo Growth Agency", three businesses (Northstar Realty (real estate, Mohali), Brightsmile Dental (clinic, Chandigarh), Summit Coaching (coaching, Panchkula)), users `admin@jawab.demo` (agency_admin), `owner@jawab.demo` and `staff@jawab.demo` (Northstar), plus one owner for each other business. Password `Demo@1234`, demo-only. All names fictional. Keep existing seed guards and flags; `--orders` becomes `--leads` (used from Sprint 1).
8. Client: rename app to `APP_NAME`; remove OrderDesk pages; new role-aware layout with `/app/*` placeholders, business switcher stub, agency signup on `/register`, demo-fill buttons for the three Jawab demo accounts, change-password page and gate.
9. Rename packages, README skeleton, `.env.example` updates.

**Acceptance:**
- No remaining references to menu, cart, checkout or orders in source or tests (grep shown in the report), except the archived PRD.
- All tests pass; lint, typecheck and build clean.
- Agency signup creates an isolated agency; an admin can create a business and a business owner; that owner logs in, is forced to change password, then sees only their business.
- The isolation suite passes for every route and fails if a route lacks an entry.
- The generic state machine has its own passing test suite.

### Sprint 1: Capture and inbox
**Build:** Lead model and indexes; `leadIntake` (normalisation, spam rules, duplicates, idempotent insert); public form API and hosted form page; `embed.js` and `docs/embed-test.html`; business form settings (toggles, consent, rotate key, embed snippet, preview); manual lead creation; inbox with filters, search, sort, pagination and URL sync; lead detail (without AI and replies, which arrive in Sprint 2: show "AI not enabled yet"); notes and call logs; follow-ups; assignment; Today queue; pipeline board using the state machine (lost reason, won value); `firstResponseAt` rules; seed ~1,500 leads over 90 days across the three businesses (≈ 60% Northstar) with language mix ≈ 45% Hinglish, 30% English, 15% Hindi, 10% Punjabi, realistic sources and UTM campaigns, pre-computed AI fields (`ai.model: 'seed'`, consistent with templates, no API calls); polling refresh; `vercel.json`; deploy guide update; first deploy.
**Acceptance:**
- Submitting the embedded form on `docs/embed-test.html` (served locally) creates exactly one lead even with double submit or replay; UTM params from the parent page are stored.
- The form rejects missing consent, honeypot and too-fast submissions; rate limit verified by a test.
- A staff user moves a lead through the pipeline; invalid moves are rejected; a stale version gets 409 and the UI shows the conflict toast.
- Logging a call on a new lead sets `firstResponseAt` exactly once.
- Full lead state-machine matrix passes. Isolation suite covers all new routes.
- Deployed: demo login works on a phone; the hosted form link works on a phone; owner verifies the embed on a local WordPress (manual, in QA checklist).

### Sprint 2: AI, real-time and the Meta webhook (**apply to Bexo after this sprint**)
**Build:** `llmService` (mocked in tests); `AiUsage` budget; job queue and worker; triage service with `inrAmount`, scoring and language; reply drafts with guardrails; reply composer UI with WhatsApp/email deep links and mark-as-sent; AI card states; Socket.io server and client (rooms, auth, events, live inbox highlight, indicator); simulated Meta webhook (handshake, HMAC, idempotency), integrations settings (verify token, secret rotation shown once), simulator button and script; `npm run eval` with both case files; demo-mode banner.
**Acceptance:**
- The 90-second demo, steps 1–4 (Section 19), works on the deployed site from a phone.
- A Hinglish enquiry with "budget 60 lakh tak" and "jaldi" is triaged with a budget max of ₹60 lakh, a timeline of `immediate`, and a `hot` score whose reasons are visible (verified on the deployed site with the real model, and in tests with a mocked model).
- A draft reply to a Punjabi enquiry is in Gurmukhi; a draft containing an outside URL has it removed; an amount not in the knowledge text is highlighted.
- The simulator creates a lead through HMAC verification; a tampered body is rejected; a replayed `leadgen_id` creates no duplicate.
- AI budget exhaustion produces a clear message and no API call (test).
- `npm run eval` has been run once with the owner's approval; real results recorded with date and model.
- New lead appears on a second logged-in device within about 2 seconds without refresh (measure and record).

### Sprint 3: Analytics, agency view and reports
**Build:** the five analytics endpoints and `explain` evidence; dashboard with charts and tiles; agency leaderboard; ad spend; CSV import (preview → commit); reports with metrics, comparisons, number-checked AI summary, template fallback, share links (hashed tokens), public report page, scheduler; OpenAPI draft.
**Acceptance:**
- Analytics numbers match hand-computed fixtures (tests), including IST day boundaries and ad-spend proration.
- Cost per lead and cost per won lead display correctly when spend exists and show "add ad spend" when it doesn't.
- A generated report's AI summary contains no number absent from its metrics (test with a mocked model that tries to add one, which triggers the fallback).
- A shared report link opens on a phone without login and contains no personal data (test asserts no seeded names or phones in the payload).
- A 200-row CSV with some invalid rows previews errors per row and commits only valid, non-duplicate rows.
- Analytics endpoints respond under 500 ms locally on the seeded dataset (measure and record actual values).

### Sprint 4: Polish and launch
**Build:** landing page; demo mode protections, nightly reset (which must also clear leads created through the public form) and sandbox purge; accessibility pass and Lighthouse scores; performance pass (bundle size, lazy-loaded routes for dashboard and settings); security review checklist (`docs/engineering-notes.md`); OpenAPI completed and Swagger in dev; README (business-first) and engineering notes; `docs/demos.md` with the four sprint videos; final deploy; tag recommendation for the owner. **[STRETCH, only with approval]** voice-note leads; drag-and-drop board.
**Acceptance:**
- Lighthouse accessibility ≥ 90 on landing, inbox, lead detail and hosted form (actual scores recorded).
- Demo accounts cannot be broken by visitors (tests for protections); a sandbox agency is purged after its TTL (test with a fake clock).
- README and engineering notes complete; every number in them is measured and dated.
- The full 90-second demo works on the deployed site on a phone.

---

## 19. The 90-second demo (the target experience)
1. Show a plain web page (or WordPress page) and paste the one-line embed snippet; the form appears.
2. On a phone, submit: "2BHK chahiye Sector 70 ke paas, budget 60 lakh tak, jaldi chahiye".
3. On the laptop, the lead appears live at the top of the inbox, tagged **Hot**, with "₹60 L max · Sector 70 · Flat · 2 BHK · Immediate" and the reasons behind the score.
4. Tap "Draft reply": a Hinglish reply that uses only Northstar's facts and proposes a site visit. Edit one word, tap "Open in WhatsApp", then "Mark as sent". The awaiting timer stops.
5. Switch to the agency view: Northstar's 30 days: leads by source, cost per lead, median response time, and a shareable weekly report link opened on the phone without login.

---

## 20. Definition of Done (per task)
Matches this PRD; no out-of-scope additions; validation, tenancy scoping and authorization in place; tests written and passing; lint, typecheck and build clean; UI has loading, empty and error states; no `console.log`, commented-out code or secrets; docs and `.env.example` updated; summary reported with real evidence; committed locally per `CLAUDE.md` git rules.

---

## 21. Non-functional targets (measure, then report actual values)
- Non-AI API p95 under 300 ms locally on the seeded dataset.
- Analytics endpoints under 500 ms locally.
- Hosted form page: under 100 KB of JavaScript transferred (excluding fonts), usable on a throttled mobile profile in under 2.5 s.
- `embed.js` under 3 KB minified.
- Triage completes within about 10 s of submission on the deployed site (depends on Gemini; record the observed range).
- Logs are structured JSON with no personal data.

---

## 22. README and docs
**README (business-first):** title and one line; live demo link and demo logins; 90-second video; the problem; how it works (diagram); features by persona; what AI does and does not do (human approval, no auto-send, number-checked summaries); evaluation results (real, dated); honest limitations (simulated WhatsApp/Meta integrations, free-tier hosting cold starts, Gemini free-tier data terms); "what I cut and why" (RAG, real messaging APIs, Redis, custom pipelines); what's next; local setup; link to engineering notes.
**`docs/engineering-notes.md`:** architecture, data model and indexes, tenancy and the isolation suite, state machine and concurrency, idempotency (forms, webhooks, CSV), HMAC and secret encryption, auth design (from Appendix A), job queue design, AI pipeline (extract → validate → rule-score; draft → guardrails → human), analytics pipelines with `explain` excerpts, test counts (actual), security checklist.

---

## 23. Risks and mitigations
| Risk | Mitigation |
|---|---|
| Scope is larger than OrderDesk | Apply after Sprint 2; Sprints 3–4 are follow-ups shown as weekly updates |
| Gemini quota, cost, latency | Per-agency daily budget, sandbox limits, retries with backoff, job queue smooths bursts, graceful failure states |
| Hallucinated facts in replies | Knowledge-only rule, URL/phone stripping, unverified-amount highlighting, human approval, eval set |
| Hallucinated numbers in reports | Number-check against metrics with template fallback |
| Prompt injection via enquiries | Delimited untrusted blocks, structured output, Zod validation, AI never takes actions |
| Cross-tenant data leaks | Scoped services, isolation suite enumerating all routes |
| Personal data exposure | Redacted logs, no PII in reports, sockets or public endpoints, erasure, fictional seed data only |
| Embed misuse (clickjacking of the app) | Only `/f/*` is frameable; app routes deny framing |
| Free hosting sleeps (scheduler, sockets) | "Generate now" button, polling fallback, `/health` ping before demos, documented |
| Name conflict | `APP_NAME` constant; check before public launch |

---

## Appendix A: Decisions carried over from the OrderDesk build (still in force)
1. Refresh cookie path `/api/v1/auth`; `httpOnly`, `SameSite=Lax`, `Secure` in production.
2. Same-origin API via a Vercel `/api/*` rewrite in production and a Vite dev proxy locally; the client calls relative `/api/v1`. Sockets connect directly to the API origin.
3. Refresh tokens hashed with SHA-256 and compared with `timingSafeEqual`; bcrypt only for passwords.
4. Refresh rotation uses compare-and-swap on the stored hash, stores the previous hash and rotation time, and applies a ~10 s grace window: a lost race returns 401 without revoking or clearing the cookie; reuse after the grace window revokes; unknown tokens never wipe a session.
5. Login runs a bcrypt compare against a dummy hash for unknown emails; one generic 401 message.
6. `optionalAuth`: no token → guest; invalid token → 401.
7. `TRUST_PROXY_HOPS` env var; verify `req.ip` after deploy.
8. Strict Zod schemas; keys starting with `$` or containing `.` are rejected; injection tests exist.
9. Error handler is a factory `createErrorHandler({ isProduction })`.
10. Idempotency: duplicate-key race caught and the existing record returned with 200; a replayed key with a different body returns the original.
11. Tests use one shared mongodb-memory-server via Vitest `globalSetup`; limiters disabled in tests except dedicated limiter tests.
12. Seed is deterministic (seeded PRNG, no `Math.random`), refuses production without `--allow-production`, `--reset` requires `--yes` and clears only seeded collections.
13. Client: access token in memory only; single-flight refresh shared by all requests; auth endpoints never intercepted; session restore is StrictMode-safe; safe return-to redirects (rejects `//`, backslashes, control characters, absolute URLs, login loops); `useSingleFlight` for submit guards.
14. Node 22 in CI and deploy (Sprint 2: `@google/genai` 3.x needs Node 22); server and client `engines` `>=22`.

### New decisions in v2
- **N1** Product renamed to Jawab; multi-tenant (agency → businesses) replaces single-restaurant.
- **N2** No embeddings/RAG: business knowledge is ≤ 4,000 characters and fits in the prompt; RAG is listed as "next" if knowledge grows.
- **N3** AI extracts, rules score: urgency is computed in code from extracted fields so it is explainable and testable.
- **N4** Embed via iframe (not shadow DOM or direct CORS posting): avoids CSS clashes and cross-site cookies; only `/f/*` is frameable.
- **N5** MongoDB job queue instead of Redis/BullMQ: no extra infrastructure; small volume.
- **N6** Webhook secrets encrypted with AES-GCM (HMAC needs the raw secret); share tokens and form keys are random and stored as hashes where lookup allows.
- **N7** Replies are sent by a human through deep links; the app records "opened" and "marked as sent" and never claims delivery.
- **N8** Integrations with Meta and WhatsApp are simulated and labelled as such everywhere.

### Decisions made during Sprint 0 (recorded at the owner's approval)
- **D1 (account gate).** A gate middleware (`accountGate`) reads the user on every authenticated request, plus the business for business roles. It rejects inactive or deleted users immediately with 401, which is stricter than the 15-minute access-token lag described in 7.3, and enforces the `mustChangePassword` rule (403 `PASSWORD_CHANGE_REQUIRED` everywhere except `me`, `change-password` and `logout`; `refresh` is not behind the gate). Role, `agencyId` and `businessId` are taken from the database, not the token, so changes apply at once. Cost: one indexed read per request (two for business roles).
- **D2 (404 before 403).** For routes that name a resource, the service first resolves it inside the caller's scope (404, with a body identical to the "does not exist" response) and only then asserts the capability (403). `requireCapability` as route middleware is used only where there is no resource to hide (for example `POST /businesses`).
- **D3 (temporary passwords).** Users created by an admin or owner get a server-generated temporary password (at least 12 characters from `crypto.randomBytes`, meeting the password rules), returned once in the create response and never logged. Only a bcrypt hash is stored and `mustChangePassword` is set.
- **D4 (database name).** The Jawab deployment uses a new database name (`jawab`) in `MONGODB_URI`, so OrderDesk collections are never mixed in. `seed --reset` clears only the seeded collections and is not used to clean old data (see `docs/deploy.md`).
- **D5 (archived businesses).** Users of an archived business are treated like inactive users: they cannot sign in or refresh (the same generic 401 as wrong credentials), and the gate returns 401 on every request. Archived businesses are hidden from list endpoints but an admin can still read one by id.
- **D6 (agency signup).** `register-agency` creates the agency, then the admin, with compensating cleanup (the agency and any partial user are deleted if a later step fails). No transaction is used, because the single-node test database has none.
- **D7 (change password).** A wrong current password is a 400, not a 401, so the client does not mistake it for an expired session. A successful change replaces the stored refresh hash, which ends every other session, and returns a fresh session for the current one. Access tokens held elsewhere live out their 15 minutes.
- **D8 (isolation suite).** Every route is registered through `defineRoute` (`routes/routeMeta.js`) with an explicit access declaration: a capability from the matrix, `self` (any logged-in user acting on their own account) or `public`. The isolation suite reads that metadata and also walks the real Express router stack (a test-only walker with its own unit tests), so a route registered without the helper is still found. The suite fails if a route has no metadata, has no isolation entry (or an entry is stale), or lacks the guards its metadata promises (token check, then account gate, plus `requireCapability` on routes with no resource to hide). For each route it proves 401 without a token, `PASSWORD_CHANGE_REQUIRED` (except the exempt `me` and `change-password`), blocked inactive and archived-business users, 404 across agencies and across businesses with a body identical to a nonexistent id, and 403 for a missing capability inside the caller's own scope.
- **D9 (seeded secrets).** The Sprint 0 seed fills form keys and verify tokens from the seeded PRNG, because they are public demo values and the seed must be reproducible. **Sprint 2 must not extend that to webhook secrets.** When Sprint 2 adds `meta.secretEnc`, the seed must generate each business's Meta webhook secret with `crypto` (random bytes) at seed time and store it AES-GCM encrypted with `SECRETS_ENC_KEY`, never derive it from the seeded PRNG, because a reproducible secret is a known secret. The seed tests then need to assert the secret differs between two seed runs, while everything else stays identical.

### Decisions made during Sprint 1 (recorded at the owner's approval)
- **D10 (render token).** The anti-bot timing rule never trusts a client-supplied time. `GET /public/forms/:formKey` returns a `renderToken`: an HMAC-SHA256 (`v1.<payload>.<signature>`) over `{ formKey, issuedAt, nonce }`. The submission returns it and the server measures the gap: under 3 s the lead is stored as spam (`too_fast`) with a normal `201 { ok: true }`, so a bot learns nothing; older than 12 h is `400 FORM_EXPIRED` (the page fetches a new token); forged, truncated, missing, from the future or issued for another form is `400`. The key is `FORM_TOKEN_SECRET`, or, when unset, HMAC(`JWT_ACCESS_SECRET`, `"jawab:form-render-token:v1"`), so a render token can never be mistaken for another signature. The token is stateless and reusable inside its window, so it only stops bots that post at once or forge times; a bot that waits 3 s is handled by the honeypot and rate limits. An `Idempotency-Key` replay is answered before the token is examined, so a late retry still succeeds.
- **D11 (demo numbers replace a WhatsApp override).** India has no reserved fictional number range, so seeded leads use `+91 00000 xxxxx`, a block nothing can dial (Indian numbers cannot start with 0 after +91). Seeded leads carry `contact.isDemo: true`; the model refuses `isDemo` outside the block and refuses real leads inside it. The UI shows a "demo number" tag and **disables** `tel:` and Open in WhatsApp for `isDemo` leads, with a short explanation. Leads from the live form have real numbers and working buttons. This **replaces** the earlier idea of a Sprint 2 demo-mode WhatsApp override. The three business display numbers move into the same block. Seeded numbers are inserted directly (never through intake), so they cannot trip the phone rule or create accidental duplicates; the seed sets `duplicateOf` itself.
- **D12 (lead routes).** List, create and the Today queue are nested under the business (`/businesses/:id/leads`, resolved with `resolveBusiness`, so admins name the business and business users can only name their own). Single-lead routes are flat (`/leads/:id`), scoped by the tenancy filter. 404 before 403 (D2) applies to both.
- **D13 (atomic counters and first response).** The notes cap (200, shared by notes and call logs) is enforced in the update filter (`'notes.199': { $exists: false }`), not read-then-write. `firstResponseAt` is set only by `updateOne` filtered on `firstResponseAt: null`. Both are tested with concurrent calls.
- **D14 (client phone validation).** The public form validates phones with a light regex only; `libphonenumber-js` runs on the server only, so the public form chunk stays small. The server is authoritative.
- **D15 (spam flag and activity).** Anyone with lead access can set or clear `isSpam` through PATCH; each change is written to the lead's `activity` list (as are assignment and follow-up changes).
- **D16 (AI fields on seeded leads).** Seeded leads carry precomputed `ai` fields marked `model: 'seed'`; the UI never presents them as Gemini output. Live leads show "Not analysed yet" until Sprint 2. Sprint 2 recomputes seed scores with the real scorer so seeded and live data agree.
- **D17 (limits).** Public submissions are limited per IP (`PUBLIC_FORM_RATE_PER_HOUR`, default 20) and per form (500 per day). The limiters are in memory (per process, reset on restart), which is acceptable for one API instance; the per-form limiter runs after the form is resolved so unknown keys cannot fill its memory.
- **D18 (form settings and key rotation).** `GET/PATCH /businesses/:id/form` and `POST /businesses/:id/form/rotate-key` need `business:configure`. The consent version increases only when the consent text actually changes. Rotation needs `{ confirmRotate: true }`, replaces the key with a new random one in a single filtered update, and the old key then gets the same 404 as any unknown key. The embed snippet is built on the server from `PUBLIC_APP_URL` (never from the request's Host or Origin), with attribute escaping, so a forged Host header cannot change what an owner pastes into a website.
- **D19 (seed leads).** About 1,500 leads over 90 days (Northstar 900, Brightsmile 330, Summit 270) from a separate seeded stream, deterministic for a given `now`. Facts are chosen first, the message is filled from a template, and the `ai` fields (marked `model: 'seed'`, template summary, documented rule score) come from the same facts. All message text lives in `server/scripts/seedLeadText.js` for review. Spam leads are about 4%, duplicates about 3%, and phones all come from `+91 00000 xxxxx` (the businesses' display numbers too).
- **D20 (public form and embed).** The entry bundle is only the router: `/f/*` (hosted form) and everything else (the authenticated app: providers, session restore) are separate lazy chunks, so a guest never mounts `AuthProvider` and never calls `/auth/refresh`. The form uses plain `fetch` and hand-written light validation (no axios, no Zod, no React Hook Form, no phone library) to keep the public route small; the server stays the real validator. After a `FORM_EXPIRED` the client refetches the token and retries once with the same idempotency key, after waiting 3.3 s, because a token younger than 3 s would file a real lead as `too_fast` spam. The idempotency key is kept across network errors and the automatic retry, and replaced after the server rejects the content. `embed.js` is vanilla (about 2 KB), creates a sandboxed iframe (`allow-scripts allow-same-origin allow-forms`), accepts resize messages only from the script's own origin and the frame's own window, and adds a plain link after 8 s if the frame never reports in. URL parameters from the host page are untrusted: only short plain strings, an http(s) address without query string, and a bare host name are kept.

---

## Appendix B: `CLAUDE.md` (replace the existing file with this)

```markdown
# Jawab: instructions for Claude Code

Jawab is a multi-tenant MERN app: an AI lead inbox for local businesses and the agencies that run their marketing. It is a hiring portfolio project; the owner must be able to explain every line.

Source of truth: docs/PRD.md (v2). The OrderDesk PRD in docs/archive/ is history only. If anything is ambiguous or conflicts, stop and ask.

## Safety rules
- NEVER read, open, cat, grep or print .env files. Read .env.example instead. Never print, log or commit secrets.
- Do not install packages that are not approved in PRD Section 4 for the current sprint without asking.
- Do not delete or modify anything outside this repository.
- No destructive database commands against real databases (drop, seed --reset, bulk deletes) without asking. Tests use mongodb-memory-server only.
- Automated tests never call the real Gemini API; mock services/ai/llmService.js. Only `npm run eval` calls Gemini, and only when the owner asks.
- Only fictional data is ever sent to Gemini.
- Only stop processes you started, by PID.

## Git rules
- You MAY run `git add` and `git commit` for completed, verified slices (tests, lint, typecheck, build green), with conventional commit messages, on the current branch.
- Commit with the owner's configured git identity. NEVER add Co-Authored-By trailers, "Generated with" lines, or any AI attribution to commits or files.
- NEVER push, create/delete/switch branches, tag, rebase, reset, amend, force or stash without explicit permission in the current conversation.
- Before each commit: run `git status`, confirm no .env, secrets, node_modules, build output or unrelated files are staged, and list what you are committing.

## How to work
1. One sprint at a time (PRD Section 18). Start with a short plan and wait for approval.
2. Small vertical slices: model → service → route → tests → UI. Run relevant tests after each slice and report briefly.
3. Do not build non-goals (PRD 3.2) or [STRETCH] items without approval.
4. For small decisions not in the PRD, pick the simplest conventional option, state it in one line, and continue. Ask when a choice affects the data model, API contract, security or tenancy.
5. Definition of Done (PRD Section 20) before calling anything done.
6. End of sprint: run each acceptance criterion and report pass/fail with evidence. Never claim unobserved results or invent numbers; say what you could not verify.

## Conventions
- Server: Node 22, Express 4, JavaScript ESM, Mongoose 9, Zod 4, pino. Client: React 18, Vite, strict TypeScript, Tailwind 3, React Query 5, React Router 6, React Hook Form + Zod.
- Layering: routes → controllers (thin) → services (business logic, always given the user/scope) → models.
- Tenancy: every tenant query goes through services/tenancy.js. Cross-tenant access returns 404. Every new route gets an entry in the isolation test suite.
- Money is integer paise; format only in the UI.
- Errors use the standard shape via the central handler; strict Zod validation on params, query, body and headers.
- AI: only services/ai/llmService.js imports @google/genai. Structured JSON output validated with Zod. AI extracts and drafts; code scores; humans send. Untrusted text is data, never instructions.
- No console.log, no dangerouslySetInnerHTML, no tokens in localStorage, no personal data in logs, sockets, reports or public responses.

## Commands
Server (cd server): npm run dev | npm test | npm run lint | npm run seed | npm run eval (ask first)
Client (cd client): npm run dev | npm test | npm run lint | npm run typecheck | npm run build
```
