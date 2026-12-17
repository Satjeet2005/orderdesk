# Deploying Jawab

Three pieces: MongoDB Atlas (database), Render or Railway (API), Vercel (client plus the `/api/*` rewrite).
The browser only ever talks to the Vercel domain, so the httpOnly refresh cookie stays same-origin.

## 1. MongoDB Atlas

1. Create a free cluster and a database user with read/write on one database.
2. Network access: allow the API host. On the free tier that usually means `0.0.0.0/0`, protected by the database user's password. Note this in your own risk list.
3. Copy the connection string and set the database name to **`jawab`**:
   `mongodb+srv://<user>:<password>@<cluster>/jawab?retryWrites=true&w=majority`

### Old OrderDesk collections are not an issue

The OrderDesk build used a different database name. Jawab uses `jawab`, so none of the old collections
(`menuitems`, `orders`, and so on) are ever read or written. There is no need for `seed --reset` or any
drop command against a real database. The old database can be left alone or deleted by hand in the Atlas UI
when you choose to.

## 2. API on Render (Railway is the same idea)

- Root directory: `server`. Build command: `npm ci`. Start command: `npm start`. Node 22.
- Health check path: `/health` (the API serves it at the root, not under `/api`).
- Set the environment variables listed below. Never commit them.
- Free-tier services sleep; the first request after idle can be slow (hosts commonly document tens of seconds; not measured here). The README says so.

### Environment variables (server)

| Variable                 | Required          | Value                                                                                                                      |
| ------------------------ | ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`               | yes               | `production` (turns on `Secure` for the refresh cookie)                                                                    |
| `PORT`                   | no                | Set by the host. Default 4000                                                                                              |
| `MONGODB_URI`            | yes               | Atlas string ending in `/jawab`                                                                                            |
| `CLIENT_ORIGIN`          | yes               | The exact Vercel origin, for example `https://jawab.vercel.app` (no trailing slash). Used for CORS                         |
| `PUBLIC_APP_URL`         | yes               | The public Vercel origin, no trailing slash. The embed snippet and hosted form link shown to owners are built from it |
| `JWT_ACCESS_SECRET`      | yes               | Random, at least 16 characters. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `JWT_REFRESH_SECRET`     | yes               | A different random value, same rules                                                                                       |
| `ACCESS_TOKEN_TTL`       | no                | Default `15m`                                                                                                              |
| `REFRESH_TOKEN_TTL_DAYS` | no                | Default `7`                                                                                                                |
| `TRUST_PROXY_HOPS`       | yes in production | Number of reverse proxies in front of the API. See below                                                                   |
| `APP_NAME`               | no                | Default `Jawab`                                                                                                            |
| `DEMO_MODE`              | no                | `true` only on the public demo: demo accounts cannot change their password or be deactivated, and the hosted form shows "Demo form. Please don't enter real personal details." (only for valid forms) |
| `FORM_TOKEN_SECRET`      | no                | At least 16 random characters; signs the public form's render token. Unset: derived from `JWT_ACCESS_SECRET` with a domain label |
| `PUBLIC_FORM_RATE_PER_HOUR` | no             | Public form submissions per IP per hour. Default 20. Counters are in memory, per process (see engineering notes) |

| `SECRETS_ENC_KEY` | **yes (production refuses to start without it)** | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts the stored webhook secrets (AES-256-GCM). Losing or changing it makes every stored secret unreadable: rotate each one afterwards |
| `PUBLIC_API_URL` | no | Where this API is reachable from outside, used to show the webhook address in Settings |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_TIER` | no | AI. Without a key, AI shows "not configured". On the free tier only demo and sandbox agencies use it |

Later sprints add variables. Each sprint updates this table.

### `TRUST_PROXY_HOPS` and `req.ip`

Rate limiting keys on `req.ip`. Behind a proxy, Express only reads the client address from
`X-Forwarded-For` when `trust proxy` is set to the right number of hops. Too low and every user shares the
proxy's IP (one user can lock everyone out). Too high and a client can spoof its IP with its own header.

- Local: `0`.
- Render directly (browser to Render): normally `1`.
- Vercel rewrite in front of Render (browser to Vercel to Render): Vercel is one proxy and Render's router is
  another, so start with `2`.

These numbers are starting points, not facts. Verify on the deployed site:

1. Call an auth endpoint from two different networks (laptop on Wi-Fi, phone on mobile data), for example
   `curl -si -X POST https://<vercel-domain>/api/v1/auth/login -H 'content-type: application/json' -d '{}'`.
2. Read the `RateLimit` response header (draft-7 format, shows `remaining`). Each network must have its own
   counter. If they share one counter, hops is too low.
3. Send the same request with a made-up header `X-Forwarded-For: 1.2.3.4`. The counter must NOT start
   fresh. If it does, hops is too high.

## 3. Client on Vercel

- Root directory: `client`. Framework preset: Vite. Build `npm run build`, output `dist`.
- `vercel.json` lives at the repository root of the Vercel project. If you set the project root to
  `client`, copy it there. It has the API rewrite and the framing/caching headers. Replace
  `YOUR-API-HOST` with the Render hostname before deploying. A test (`client/src/test/vercelHeaders.test.ts`)
  evaluates the header rules against sample paths:

  | Path | `Content-Security-Policy` | `X-Frame-Options` | `Cache-Control` |
  | --- | --- | --- | --- |
  | `/f/*` (hosted form) | `frame-ancestors *` (any site may embed it) | none | none |
  | everything else | `frame-ancestors 'none'` | `DENY` | none |
  | `/embed.js` | `frame-ancestors 'none'` | `DENY` | `public, max-age=3600` |

  The `/f/*` rule and the negative-lookahead rule `/((?!f/).*)` never match the same path, so no path
  gets two policies. `X-Frame-Options` is deliberately absent on `/f/*`: it cannot express "any site"
  and would override `frame-ancestors` in some browsers.

- `PUBLIC_APP_URL` (server env) must be the Vercel origin. The embed snippet shown to owners is built from it
  on the server, never from the request.
- After deploying, check the real headers (replace the host and a real form key):

  ```
  curl -sI https://<vercel-domain>/f/<form-key>   | grep -i -E 'content-security-policy|x-frame-options'
  curl -sI https://<vercel-domain>/login          | grep -i -E 'content-security-policy|x-frame-options'
  curl -sI https://<vercel-domain>/embed.js       | grep -i cache-control
  ```

  Expected: `frame-ancestors *` and no `x-frame-options` for the first, `frame-ancestors 'none'` and `DENY`
  for the second, `public, max-age=3600` for the third.
- Single page app fallback: Vercel's Vite preset serves `index.html` for unknown paths. Check that
  a refresh on `/app/inbox` works.
- Leave `VITE_API_URL` unset: the client uses relative `/api/v1` URLs.
- Set `VITE_SOCKET_URL` to the API's own address (for example `https://jawab-api.onrender.com`).
  Live updates use a WebSocket, and **WebSockets do not pass the Vercel rewrite** that serves
  `/api`, so the browser has to reach the API directly. Without it the page tries its own origin,
  the socket fails, and the connection indicator says "Offline": the app still works, it just
  stops updating by itself. The API's `CLIENT_ORIGIN` must be exactly the site's origin, or the
  socket is refused (the same check as CORS, no wildcards). Verify on the deployed site: open the
  inbox in two browsers, add a lead in one, watch it appear in the other, and confirm the
  indicator reads "Live". A free-tier host that sleeps delays the first connection and ends
  sockets while asleep; the client reconnects and refetches.

## 4. First data

Run the seed yourself, locally, pointing at the `jawab` database:

```
cd server
npm run seed
```

It creates a demo agency, three businesses, five demo users (password `Demo@1234`) and about 1,500 fictional leads
over 90 days (`--leads 0` for none; the CLI allows up to 10,000). The leads are labelled `ai.model: 'seed'`: a rule
score, not a model's output. The seed refuses to run in production unless you pass `--allow-production`, and `--reset`
needs `--yes` (and deletes agencies, businesses, users and leads). Do not run it against the public database until you
mean to.

The seeded Northstar form key is public on purpose (demo data); `docs/embed-test.html` uses it. Real businesses get
random keys, and owners can replace a key in Form settings.

## 5. Checks after deploying (Sprint 1, slices 5 to 8)

Each of these needs the real site; none can be proved by the automated tests. Tick them in `docs/qa-checklist.md`.

1. **Headers** (curl block in section 3): the hosted form is frameable by any site, everything else is not, and
   `/embed.js` is cached for an hour.
2. **Embed:** serve `docs/embed-test.html` on a second origin, change its form key to the deployed Northstar key and its
   script address to `https://<vercel-domain>/embed.js`, and submit. One lead appears in the inbox with the host page
   address and the UTM values.
3. **Snippet host:** Form settings shows a snippet that points at `PUBLIC_APP_URL`, not at the API host or whatever host
   you browsed to.
4. **Demo notice:** with `DEMO_MODE=true`, `/f/<key>` shows the demo note above the submit button; with it off, it does
   not. An unknown key and a disabled form show the same "not available" page.
5. **Key rotation:** replace the key in Form settings; the old hosted link and embed show "not available"; the new snippet
   works.
6. **`TRUST_PROXY_HOPS`:** the two-network test in section 2, now including `POST /api/v1/public/forms/<key>/submissions`
   (a rate-limited public route).
7. **Refresh on deep links:** `/app/today`, `/app/board`, `/app/settings/form`, `/app/leads/<id>` and `/f/<key>` do not 404.

## 6. Dependency advisories

`npm audit` is not part of the build. Last run 2026-12-12: server `mongoose`/`mongodb` (critical; fix is a major
upgrade to mongoose 9) and client `react-router-dom`/`react-router` (high and moderate; fix is a major upgrade to
React Router 7). Neither has been upgraded; decide before the public deploy (see `docs/engineering-notes.md`).
