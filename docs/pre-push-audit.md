# Pre-push secrets audit

Run on commit `dc7d596` (59 commits before this note, 2 branches, 0 stashes, 379 tracked files). No
`.env` file was opened: every check below is a git command or a pattern count, and no matched value
was printed.

## Environment files

| Check | Command | Result |
| --- | --- | --- |
| Ignored | `git check-ignore -v server/.env client/.env .env` | all three ignored (`.gitignore:2`, `server/.gitignore:2`) |
| Tracked | `git ls-files \| grep -iE '(^\|/)\.env'` | only `client/.env.example` and `server/.env.example` |
| Ever added in history | `git log --all --diff-filter=A --name-only --format= \| grep -iE '(^\|/)\.env'` | only those two example files, once each |

`server/.env.example` has empty values for `MONGODB_URI`, `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.
`client/.env.example` has no secret-like names.

## Credential patterns (`git grep` on the tracked tree, and over every commit with `git rev-list --all`)

| Pattern | Tracked files matching | History matches |
| --- | --- | --- |
| Google or Gemini key, `AIza` followed by 30 or more key characters | 0 | 0 |
| Private key block (`-----BEGIN ... PRIVATE KEY-----`) | 0 | 0 |
| `*_SECRET`, `*_KEY`, `*_TOKEN`, `*_PASSWORD` assigned a hex value of 40 or more characters | 0 | 0 |
| The same names assigned a base64-like value of 32 or more characters, whole line | 0 | 0 |
| `sk-`, `ghp_`, `xox*-` or `AKIA` tokens | 0 | 0 |
| `mongodb://` or `mongodb+srv://` URL with a user and password part | 1 (`docs/deploy.md`, a placeholder) | 0 non-placeholder |

The last row's single match has a placeholder where the password goes. The count of matches whose
password part is not an obvious placeholder (`<...>`, `PASSWORD`, `changeme`, `x...`, `example`,
`YOUR_...`) is 0 over all history.

## Secret-like names in tests, scripts, docs and the README

21 string literals are assigned to names containing `SECRET`, `KEY`, `TOKEN` or `PASSWORD`. 18 contain an
obvious fake marker (`test`, `fake`, `canary`, `demo`, a repeated character, `1234`...). The other 3:
`client/src/pages/IntegrationsPage.test.tsx:10` is a string starting `whsec_SECRETVALUE_` followed by the
alphabet (obviously fake); `server/tests/leadFactsDto.test.js:11` and `:12` are marker words for "this must
not appear in a list response", not secrets. `server/src/config/env.js` holds validation rules, not
values. `.github/workflows/ci.yml` sets only `NODE_ENV: test`.

## What the repository shows if it is made public

- **Demo logins**: `admin@jawab.demo`, `owner@jawab.demo`, `staff@jawab.demo`,
  `owner.brightsmile@jawab.demo`, `owner.summit@jawab.demo`, all with password `Demo@1234`. Documented as
  demo-only in the README, `docs/deploy.md`, `client/src/features/auth/demoAccounts.ts` and
  `server/scripts/seedData.js`, and shown on the login page. They exist only where someone runs the seed.
  On a public database they are public accounts: set `DEMO_MODE=true` there (demo accounts cannot change
  their password or be deactivated) and never put real data in that database.
- **Deterministic demo values**: the seed uses a fixed seed (`20260101`), so anyone who reads the code can
  compute each seeded business's public form key and Meta webhook **verify token**. The form key is public
  by design (`docs/deploy.md`), and the form is rate limited and demo-labelled. A verify token only answers
  the webhook handshake. The webhook **signing secret** is random at seed time and stored encrypted, so it
  is not derivable.
- **Fictional data**: every business, person, phone number and e-mail in the seed and tests is made up
  (demo-block numbers; `.demo`, `.example` and `.test` domains, plus one fictional `sunrisehomes.in` in a
  test fixture).
- **Git identity**: all 59 commits carry the owner's configured git name and e-mail address; pushing
  publishes both.
- **Not present**: no API keys, no database URL with a password, no private keys, no `.env`, no CI secrets.

## Not verified

- No dedicated scanner (gitleaks, trufflehog) was available, so the patterns above are mine and a secret
  in an unusual shape would not be found.
- Binary files are not scanned (`git grep -I`), and `node_modules` is untracked.
- Nothing outside this repository (the remote, other clones, a deployed host's variables) was checked.
- The real `.env` files were deliberately not read, so whether a real key was ever pasted somewhere else is
  unknown to me.
