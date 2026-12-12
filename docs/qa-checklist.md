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

## Embedded form (needs a deployed site or two local ports)

- [ ] Follow `docs/embed-test.html` (page on port 8080, app on 5173): the form appears, the frame resizes as errors appear and disappear, no scroll bar inside the frame.
- [ ] Submit from the embedded form; the lead shows in the inbox with the host page address and the UTM values from the test URL (and no other query text).
- [ ] Two embeds on one page both work. Rotating the form key makes the old embed show "This form is not available".
- [ ] Block the frame (CSP `frame-src 'none'` on the host page): the plain "Open the contact form" link appears after about 8 seconds.
- [ ] Deployed: the three `curl -sI` header checks in `docs/deploy.md` give the expected output; `/login` cannot be framed by another site.
- [ ] On a real phone and in a WordPress page (paste the snippet into a Custom HTML block): the form is usable, the keyboard does not hide the field being typed in.
- [ ] Screen reader: fields and errors are announced, the hidden "Company website" field is never announced or reachable with Tab.
- [ ] Lighthouse (mobile) on `/f/<key>`: record performance and accessibility scores here.
- [ ] Leave the form open for over 12 hours (or edit the token age in a test environment), then submit: it refreshes and sends without losing the answers.

## Inbox, lead detail, Today and board (slices 7 and 8)

- [ ] Inbox: each filter (status, source, assignee, awaiting reply, spam) changes the list and the URL; paste the URL in a new tab and the same filters apply; "Load more" appends and the count is right.
- [ ] Search finds a lead by name fragment, by phone digits typed with spaces, and by a word in the message.
- [ ] Seeded leads say "Auto-scored (rules)", never "AI" or "Gemini".
- [ ] Demo numbers (`+91 00000 xxxxx`): Call and WhatsApp are disabled with the "Demo number" tag; a lead with a real-looking number opens the phone dialer (`tel:`) and WhatsApp (`wa.me`) on a real phone.
- [ ] Two browsers, one lead: change it in one, then change it in the other without reloading. The second shows "This lead was updated by someone else" and nothing is overwritten.
- [ ] Staff login: no Reopen on a lost lead, no Delete, no Form settings in the menu, and `/app/settings/form` shows "not allowed". Owner login: all three are present.
- [ ] Switch business (admin) and log out: no rows of the previous business flash on screen, even briefly.
- [ ] Today: awaiting-first-reply is oldest first with ages; "Mark contacted", "Done" and "Snooze" each work in one tap; "Snooze to tomorrow 10:00" really is 10:00 in your time zone.
- [ ] Board (desktop): each column shows its own count and "Load more"; drag a card to a highlighted column; illegal columns do not highlight and do not accept a drop; dropping on Lost asks for a reason.
- [ ] Board (real phone, touch): dragging is not needed; every card's "Move to..." opens a list of only the legal moves; moving works and the card changes column.
- [ ] Board, two browsers: move a card in one, then move the same card in the other. The second card snaps back with "was updated by someone else, so the move was undone".
- [ ] Keyboard only: "Move to..." opens a dialog, focus lands inside, Escape closes it and focus returns to the button that opened it; the lost-reason and won-value dialogs behave the same.
- [ ] Screen reader pass (NVDA/VoiceOver/TalkBack): after a move the status message is announced; column headings include counts; status is announced as text, not only colour; dialogs are announced with their titles.
- [ ] 360 px wide (real phone or DevTools): the inbox, lead detail, Today, board (one column at a time with the column buttons) and form settings have no horizontal scroll; buttons are easy to hit; the bottom bar stays.

## Form settings (slice 8)

- [ ] Owner: toggle "Form is switched on" off; `/f/<key>` shows "not available"; on again, it works.
- [ ] Change the consent wording: the page says the version will go up; after saving it shows the new version; a new submission stores the new version, an old lead keeps the old one.
- [ ] Copy snippet and Copy link put the right text on the clipboard (paste it somewhere), in Chrome, Firefox and Safari, and on a phone. If the browser refuses, the fallback message appears and the text can be selected.
- [ ] Replace form key: the dialog warns embeds will stop; "Replace key" stays disabled until the box is ticked; afterwards the new snippet is shown; the old key's page shows "not available" (same page as a key that never existed).
- [ ] Paste the new snippet into a WordPress Custom HTML block on a real site: it works.

## Hosted form extras (slices 5 and 6)

- [ ] With `DEMO_MODE=true` the note "Demo form. Please don't enter real personal details." is visible above the submit button and a screen reader reads it; with it off, the note is absent.
- [ ] Headers on the deployed site (`curl -sI`, three commands in `docs/deploy.md` section 3) match the expected output.
- [ ] Hindi and Punjabi: a native reader reviews the demo lead messages and the form wording (nothing has been reviewed yet).
- [ ] Lighthouse (mobile) on the inbox, lead detail, Today, board, form settings and `/f/<key>`: record the scores here: **[not run]**.

## Add lead (slice 11)

- [ ] Staff, owner and admin (with a business chosen) can open "Add lead" from the inbox; on a 360 px phone the dialog fits, the keyboard does not hide the field being typed in, and the buttons are easy to hit.
- [ ] Add a lead with a phone number typed with spaces (98765 43210): it appears at the top of the inbox with no refresh, labelled "Added by hand (Walk-in)" (or the channel you chose).
- [ ] Add a second lead with the same number: the confirmation says "Linked to an earlier enquiry from the same contact" and the link opens the first one; the inbox row shows "Possible duplicate".
- [ ] Switch off Wi-Fi, press "Add lead", switch it on, press again: exactly one lead exists (look in the inbox).
- [ ] Screen reader: the confirmation is announced after the dialog closes; field errors are read with the field.

