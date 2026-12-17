# Manual QA, Sprint 2 (AI, live updates, Meta simulator)

Everything here needs a person, a browser or a phone. Automated tests cover the logic; they cannot
cover a real WhatsApp, a real second device, real timing, or how the page feels. Record what you
actually saw in the **Observed** column (date, pass or fail, and numbers). Leave a cell blank rather
than writing what you expect.

Nothing in the Observed columns has been filled in yet. As of this file's last edit, **no step in it
has been run by a person.**

## 0. Before you start

You need: MongoDB Atlas (a database you can fill with demo data), Node 22 or later, two browsers (or
one browser and a private window, or a phone), and a Gemini API key **only for the AI steps**.

| Setting (`server/.env`, never commit it) | Value for this QA |
| --- | --- |
| `MONGODB_URI` | your Atlas URI (a database you do not mind seeding) |
| `CLIENT_ORIGIN` | exactly `http://localhost:5173` |
| `PUBLIC_APP_URL` | `http://localhost:5173` |
| `DEMO_MODE` | `true` (sections 3, 4, 6, 9, 10), `false` where a step says so |
| `GEMINI_API_KEY` | your key (sections 4, 6, 10). Leave it empty for step 4.1 |
| `GEMINI_TIER` | `free` is fine: the seeded demo agency is allowed to use AI on it |
| `AI_MIN_INTERVAL_MS` | leave at `6000` |
| `ACCESS_TOKEN_TTL` | `15m` normally; `1m` for section 2 only |

`client/.env`: set `VITE_SOCKET_URL=http://localhost:4000` (the Vite dev proxy also forwards
`/socket.io`, so this is optional locally). Leave `VITE_API_URL` empty.

Only fictional data may reach Gemini on the free tier (Google may use free-tier input to improve its
products). Type invented names and messages. A real phone number is fine in the **contact** field
(the model never sees contact details) but never put real personal details in a message.

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 0.1 | `cd server && npm install && npm run seed` | Seed finishes and prints the demo logins | |
| 0.2 | `cd server && npm run dev`, then `cd client && npm install && npm run dev` | API on :4000, client on :5173, no errors in either terminal | |
| 0.3 | Browser A: open `http://localhost:5173`, log in as `owner@jawab.demo` / `Demo@1234` | You land in the Northstar Realty inbox | |
| 0.4 | Browser B (a second browser, a private window, or a phone on the same Wi-Fi at `http://<laptop-ip>:5173`): log in as `staff@jawab.demo` / `Demo@1234` | Staff inbox for the same business. (A phone needs `CLIENT_ORIGIN` set to the exact address you typed, and the server restarted.) | |

## 1. A new lead appears on a second device (PRD acceptance: "within about 2 seconds")

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 1.1 | In A, go to **Settings, Form settings**, press **Open the hosted form**. Keep the inbox open in B | Hosted form opens. B shows the inbox with the connection line reading **Live** | |
| 1.2 | In the hosted form (use a **different tab or device from B**), fill an invented name, phone `98765 43210` style number, and the message `2BHK chahiye Sector 70 ke paas, budget 60 lakh tak, jaldi chahiye`, tick consent, submit | The form says it was received | |
| 1.3 | Watch B without touching it | The new lead appears at the top of the inbox with a **New** marker, without a refresh. **Record the delay**: screen-record both devices and count, or note the clock when you press Submit and when the row shows. Write the number of seconds in Observed. | |
| 1.4 | Stay in B. Wait for the analysis | The same row changes to **Updated**, shows one line of facts such as **₹60L max · Sector 70 · 2BHK** (only the values that were found), and a score chip such as **Hot 100 · AI-scored** | |
| 1.5 | In B, press **Add lead**, add a lead by hand | A sees it appear live too (both directions work) | |
| 1.6 | Open the **Board** and **Today** in B while A submits another lead | The lists refresh quietly. There is no row marker there (highlighting is inbox only; this is a documented limit) | |

## 2. Reconnect after the access token expires

Set `ACCESS_TOKEN_TTL=1m` in `server/.env` and restart the API. Put it back to `15m` afterwards.

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 2.1 | Log in again in B (a fresh token), open the inbox, confirm **Live** | Live | |
| 2.2 | Wait 3 minutes without clicking anything in B | The page stays logged in. The line may briefly say **Reconnecting…** and must return to **Live** on its own. It must not stay Offline and must not log you out | |
| 2.3 | In A submit a new lead through the hosted form | B shows the new lead live (no refresh) | |
| 2.4 | In the API terminal, look at the log lines for sockets | Only event names, reasons and roles. No tokens, no names, no phone numbers, no message text | |
| 2.5 | Stop the API (Ctrl+C in its terminal, your own process), wait 10 seconds, start it again | B goes **Reconnecting…**, then **Live** again by itself within a few seconds of the API being back | |

## 3. Connection indicator and offline

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 3.1 | In B, open browser DevTools, Network tab, switch to **Offline** | The line reads **Offline: live updates are paused** (or **Reconnecting…** first) | |
| 3.2 | While offline, submit a lead from A | Nothing changes in B | |
| 3.3 | Switch B back to **No throttling** | **Live** returns, and the lead you submitted while offline is now in the inbox (a catch-up refresh) | |
| 3.4 | Read the line with a screen reader or just look at it | The state is in words, not only colour | |

## 4. The AI card, every state

Open a lead (click its row). The card is titled **Lead score and analysis**.

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 4.1 | Stop the API, **empty** `GEMINI_API_KEY`, restart, submit a lead | Card says **Not analysed yet** and **AI analysis is not switched on for this server.** The lead is still in the inbox | |
| 4.2 | Put the key back, restart, submit the 60 lakh message from step 1.2 | **Analysing…** for a few seconds, then the card shows: a summary, **Hot** with a score, **What the AI found** (**What they want**: Wants to buy; **When**: Within 2 weeks; **Budget**: Up to ₹60 lakh; **Where**: Sector 70; **Requirement**: for example a 2BHK flat), each with the visitor's own words, and **Why this score (rules)** with points that add up to the score. **Record how many seconds it took** (PRD target: within about 10 s). | |
| 4.3 | Look at the timeline line | It says where the timeline came from: "read from their words by our rules" for "jaldi" | |
| 4.4 | Submit `Agle mahine tak shift hona hai, 2bhk, budget 55 lakh` | Timeline shows **In 1 to 3 months**, not "as soon as possible" | |
| 4.5 | Open an old seeded lead (scroll down in the inbox) | **Demo data. This score comes from simple rules.** It never says AI or Gemini for seeded leads | |
| 4.6 | Set `AI_DAILY_CALLS_PER_AGENCY=2` and `AI_DEMO_RESERVE=0`, restart, submit three leads in a row | The third one says **Not analysed yet** and **Today's AI limit has been reached, so this lead was not analysed.** No error page. Restore the settings afterwards | |
| 4.7 | In the card of that lead (as owner) | **Re-run analysis** is offered. When the limit is back it works and the card goes to **Analysing…** | |
| 4.8 | Set `DEMO_MODE=false`, restart, register a new agency at `/register`, add a lead | **AI analysis is not enabled for this account.** (Only the seeded demo and sandbox agencies may use the free tier.) Restore `DEMO_MODE=true` | |
| 4.9 | Submit an obvious spam message (`Earn 5000 daily from home, click now`) | Marked as spam by our rules or the AI; score 0; the card says why. No crash | |

## 5. Send a test lead (simulated Meta Lead Ads)

As the owner (A).

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 5.1 | **Settings, Integrations** | Labelled **Webhook (simulated)**. Shows the **Webhook URL** and **Verify token**. **Send test lead** is disabled with "Create a secret first." | |
| 5.2 | Press **Create secret** | A secret is shown once: "Copy this secret now. It will not be shown again." Copy it somewhere | |
| 5.3 | Close the notice and reload the page | The secret is **not** shown any more ("Secret hidden. It cannot be shown again.") | |
| 5.4 | Tick the box, press **Send test lead** | **Test lead received. It is marked as a simulated Meta lead.** The lead is in the inbox with the Meta (simulated) source and appears live in B | |
| 5.5 | Press **Rotate secret** and confirm | A new secret is shown once; the old one no longer works for the simulator script (`META_SIM_SECRET=<old secret> node scripts/simulateMetaLead.js --url http://localhost:4000 --business <business id>` is rejected; with the new secret it creates a lead; running it twice with the same `--leadgen-id` creates one lead, not two) | |

## 6. Reply composer (draft, WhatsApp, mark as sent)

Use a **new lead made with Add lead whose contact phone is a real number you control** and a made-up
name and message (for example name `Asha Test`, message `2BHK flat ke baare mein batayiye`). Demo
leads use fictional numbers and deliberately have no WhatsApp link.

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 6.1 | Open the lead, press **Draft a reply** | **Drafting…**, then **Draft ready. Read it and change anything you like.** The text is in the lead's language (Hinglish here) and uses only facts from Northstar's business details; it suggests a next step | |
| 6.2 | Change one word and save | **Your text is saved as a draft.** | |
| 6.3 | Try the draft on a lead that wrote in Punjabi (Gurmukhi) | The draft is in Gurmukhi (record yes or no: this needs the real model) | |
| 6.4 | Make a lead that asks a price the business details do not answer (for example `3BHK ka exact rate kya hai?`) and press **Draft a reply** a few times | A good draft says the team will confirm the price. **If** a draft names a rupee amount that is not in the business details, the amount is **highlighted**, the draft carries a warning, and the link and **Mark as sent** stay off until you tick "I checked the amounts in this message and they are correct." This cannot be forced on demand: record what you saw, including "never happened in N tries". (The guard itself is covered by automated tests.) | |
| 6.5 | **On a phone** with WhatsApp installed, open this lead and press **Open in WhatsApp** | WhatsApp opens on that number with your text filled in. Message: "Link opened. We cannot see whether you sent it…" | |
| 6.6 | Do **not** press send in WhatsApp, return to Jawab, press **Mark as sent** | **Marked as sent.** The lead's "awaiting reply" timer stops and shows "Replied in …" | |
| 6.7 | Press **Mark as sent** on a second draft of the same lead | The first response time does not change | |
| 6.8 | Try **Open in WhatsApp** on a seeded demo lead | No link; text explains it is a fictional demo number | |

## 7. Staff versus owner

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 7.1 | In B (staff), look at the navigation | No **Integrations** and no **Form settings** | |
| 7.2 | In B type `http://localhost:5173/app/settings/integrations` in the address bar | The page says **You don’t have access to this page**, not the integration settings | |
| 7.3 | In B open a lead that was not analysed | **Re-run analysis** is **not** shown to staff. In A (owner) it is | |
| 7.4 | In B press **Draft a reply** | Staff can draft, edit, open and mark as sent | |
| 7.5 | Log in as `admin@jawab.demo`, use the business switcher to open another business, then switch back | Lists change with the business; nothing from the other business stays on screen | |

## 8. Cross-business safety (quick look)

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 8.1 | As `owner.brightsmile@jawab.demo`, open `/app/leads/<an id copied from a Northstar lead URL>` | The not-found page, the same as for an id that does not exist at all | |
| 8.2 | In that account's browser, check the socket: no Northstar lead appears live | Nothing from Northstar appears | |

## 9. Demo banner and demo form notice

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 9.1 | With `DEMO_MODE=true`, open the app | An amber **Demo:** banner: "everything here is fictional. Meta Lead Ads are simulated…" | |
| 9.2 | Dismiss it, navigate between pages, reload | Stays dismissed in this tab. Open a new tab or window: it shows again | |
| 9.3 | Open the hosted form | A line: **Demo form. Please don't enter real personal details.** | |
| 9.4 | Set `DEMO_MODE=false`, restart | Neither the banner nor the form notice shows | |

## 10. The 90-second demo, on a phone (steps 1 to 4)

Follow `docs/demo-script.md` from start to finish, on a phone for the form and on the laptop for the
inbox. This is the PRD's Sprint 2 acceptance and it is meant for the **deployed** site; do it locally
first (same network), then again once deployed.

| Step | Do | Expected | Observed |
| --- | --- | --- | --- |
| 10.1 | Run the whole script once, with a stopwatch | It fits in 90 seconds. Record the real time | |
| 10.2 | Note every place the AI card said **Analysing…** or **Not analysed yet** | The fallback lines in the demo script cover them. Record which one you needed | |
| 10.3 | Deployed site only: repeat 10.1 | Same. **Not possible until a deploy exists.** | |

## When something looks wrong

Write it in Observed with the step number, what you saw, and a screenshot name. Do not fix it on the
spot and re-run: a failed step is information.
