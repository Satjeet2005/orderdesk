# Manual QA checklist

Automated tests cover logic, not the real network, a real phone or a real Atlas cluster. Tick these by hand
before calling a sprint done. Record the date and the commit.

## Real Atlas smoke test (database name `jawab`)

- [ ] `.env` in `server/` points at Atlas with `/jawab` in the connection string.
- [ ] `npm run seed` completes and prints the demo logins.
- [ ] In Atlas, the collections are in `jawab` only. Nothing was written to the old OrderDesk database.
- [ ] Sign up a new agency at `/register`. A second agency in Atlas has its own `agencies` document.
- [ ] Indexes exist (users email unique, businesses, agencies) in the Atlas UI.

## Deployed site

- [ ] `https://<api-host>/health` returns `{"status":"ok"}`.
- [ ] Site loads over HTTPS; refreshing `/app/inbox` and `/login` does not 404.
- [ ] Log in as each demo user and confirm the landing page: admin `/app/agency`, owner and staff `/app/inbox`.
- [ ] Reload after login: the session is restored (refresh cookie works same-origin). Log out and reload: stays logged out.
- [ ] `TRUST_PROXY_HOPS` check from `docs/deploy.md` (two networks, spoofed `X-Forwarded-For`).
- [ ] CORS: no errors in the console.

## Roles and forced password change

- [ ] As agency admin: create a business, then an owner for it. The temporary password is shown once.
- [ ] Log in as that owner: you are sent to `/change-password` and cannot open `/app/inbox` first.
- [ ] Change the password; you land on the inbox and see only your business.
- [ ] A staff user sees only Inbox, Today and Board.
- [ ] Admin switcher: pick a business, the URL gets `?b=<id>`; back returns to the previous business; paste the URL in a new tab.
- [ ] Owner opens `/app/inbox?b=<another business id>`: still their own business, no switcher.

## Real phone

- [ ] Bottom bar shows Inbox, Today, Board, More; More opens and closes; no horizontal scroll.
- [ ] Tap targets are comfortable; the keyboard does not hide the form fields on login and change password.
- [ ] Password manager offers to save on login and to update on change password.
- [ ] Hindi and Punjabi text (paste `नमस्ते`, `ਸਤ ਸ੍ਰੀ ਅਕਾਲ` into a text field) renders with real glyphs, not boxes.

## Browser checks

- [ ] Latest Chrome, Firefox and Safari: login, signup, change password, navigation.
- [ ] Keyboard only: skip link works, every control reachable, focus visible, menu toggle announces expanded state.
- [ ] Screen reader spot check: navigation landmarks are named (Primary, Bottom), errors are announced.
- [ ] 200% zoom and a 320 px wide window: nothing is cut off.
- [ ] Active navigation item is identifiable without colour (underline and bold).
- [ ] DevTools, Application: no tokens in localStorage or sessionStorage; the refresh cookie is HttpOnly, Secure, path `/api/v1/auth`.
