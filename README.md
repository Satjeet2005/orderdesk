# Jawab

An AI lead inbox for local businesses and the agencies that run their marketing: every enquiry in one place, with a drafted reply that a human approves before anything is sent.

> Work in progress. Sprint 0 (foundations: tenancy, roles, auth, shell) is done; the lead inbox arrives in later sprints. Sections marked TODO are not written yet.

## Live demo

TODO: link after deployment. Demo logins (shown on the login page, demo data only): `admin@jawab.demo`, `owner@jawab.demo`, `staff@jawab.demo`, password `Demo@1234`.

## 90-second video

TODO

## The problem

TODO

## How it works

TODO: diagram. Today: an agency signs up, creates businesses and owners; owners and staff see only their own business.

## Features by persona

- **Agency admin:** one agency, many businesses; business switcher; creates businesses and owners (temporary password, forced change on first login). Implemented in Sprint 0.
- **Business owner:** TODO
- **Business staff:** TODO

## What AI does and does not do

TODO. Rules already fixed in the PRD: AI extracts and drafts, code scores, humans send. No auto-send.

## Evaluation results

TODO: real, dated numbers from `npm run eval` once it exists.

## Honest limitations

TODO. Known so far: simulated WhatsApp and Meta integrations, free-tier hosting cold starts, Gemini free-tier data terms.

## What I cut and why

TODO

## What's next

TODO

### Known limits (TODO: expand)

- **Inbox search scale.** Search is an escaped, case-insensitive substring match on name, email, message and the phone digits, always inside one business. It cannot use an index, so it scans that business's leads: fine for thousands of leads per business (the demo has about 900 in the largest), not for hundreds of thousands. The next step would be a text or Atlas Search index, with care for Hindi and Punjabi tokenisation.

## Local setup

Requirements: Node 20, a MongoDB database (Atlas, or local).

```
# API
cd server
cp .env.example .env     # fill in MONGODB_URI and two JWT secrets
npm install
npm run seed             # demo agency, 3 businesses, 5 users
npm run dev

# Client (second terminal)
cd client
npm install
npm run dev              # http://localhost:5173, proxies /api to :4000
```

Checks: `npm test` and `npm run lint` in `server/`; `npm test`, `npm run lint`, `npm run typecheck` and `npm run build` in `client/`. Tests use an in-memory MongoDB and never call external services.

Deployment: see [docs/deploy.md](docs/deploy.md). Manual checks: [docs/qa-checklist.md](docs/qa-checklist.md).

## Engineering notes

See [docs/engineering-notes.md](docs/engineering-notes.md) (in progress). TODO: architecture, data model, tenancy and the isolation suite, state machine, auth design, security checklist). The product spec is [docs/PRD.md](docs/PRD.md).
