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
- Server: Node 20, Express 4, JavaScript ESM, Mongoose 8, Zod 4, pino. Client: React 18, Vite, strict TypeScript, Tailwind 3, React Query 5, React Router 6, React Hook Form + Zod.
- Layering: routes → controllers (thin) → services (business logic, always given the user/scope) → models.
- Tenancy: every tenant query goes through services/tenancy.js. Cross-tenant access returns 404. Every new route gets an entry in the isolation test suite.
- Money is integer paise; format only in the UI.
- Errors use the standard shape via the central handler; strict Zod validation on params, query, body and headers.
- AI: only services/ai/llmService.js imports @google/genai. Structured JSON output validated with Zod. AI extracts and drafts; code scores; humans send. Untrusted text is data, never instructions.
- No console.log, no dangerouslySetInnerHTML, no tokens in localStorage, no personal data in logs, sockets, reports or public responses.

## Commands
Server (cd server): npm run dev | npm test | npm run lint | npm run seed | npm run eval (ask first)
Client (cd client): npm run dev | npm test | npm run lint | npm run typecheck | npm run build
