# The 90-second demo (Sprint 2: steps 1 to 4)

Written against the interface as it is built today, not against the PRD's wish list. The PRD's step 5
(agency view, cost per lead, weekly report link) is Sprint 3 and **does not exist yet**: stop at step 4.

Not yet rehearsed. The timings below are budgets to aim for, not measurements. Rehearse it once on the
real deployment with a stopwatch and write the real time in `docs/manual-qa-sprint2.md`, step 10.1.

## Before you press record (not part of the 90 seconds)

- Logged in on the laptop as `owner@jawab.demo` (password `Demo@1234`), Northstar Realty's **Inbox** open. The line under the header reads **Live**.
- A second page, `docs/embed-test.html` (or any page that already has the snippet), open in one tab, and the hosted form link ready on the phone.
- On the phone, the message typed but not sent: `2BHK chahiye Sector 70 ke paas, budget 60 lakh tak, jaldi chahiye`, with an invented name and a phone number you control.
- The AI is warm: send one throwaway lead a minute earlier so the first call of the day is not the demo. (Free-tier hosts sleep; the first request after idle can be slow.)
- `DEMO_MODE=true`, so the form says "Demo form. Please don't enter real personal details." and the banner shows. Dismiss the banner.

## The script

| Time | Say and do | What you should see |
| --- | --- | --- |
| 0:00 | "This is any website. One line of code puts the enquiry form on it." Show the snippet in **Settings, Form settings** (**Copy snippet**), then the test page with the form on it. | The form, with the demo notice |
| 0:15 | "A customer fills it on their phone, in the language they actually write in." On the phone, submit the Hinglish message. | The phone says the enquiry was received |
| 0:25 | "On the owner's laptop, nothing is refreshed." Look at the inbox. | A new row at the top with a **New** marker within a couple of seconds. It first shows no score |
| 0:35 | "A few seconds later the AI has read it." Watch the same row. | The marker changes to **Updated**. A line of facts appears (for example **₹60L max · Sector 70 · 2BHK**) and a chip: **Hot 100 · AI-scored** |
| 0:42 | "Open it." Click the row. Point at **Lead score and analysis**. | **What the AI found**: *Wants to buy · Within 2 weeks · Up to ₹60 lakh · Sector 70*, each with the customer's own words quoted. **Why this score (rules)**: the points that add up to the score |
| 0:55 | "The AI only reads. The score is plain rules you can check, and a budget it cannot quote is thrown away." | |
| 1:00 | "Now the reply." Press **Draft a reply**. | **Drafting…**, then **Draft ready.** A short Hinglish message that uses only Northstar's facts and suggests a visit |
| 1:10 | Change one word. Press **Save changes**. | **Your text is saved as a draft.** |
| 1:15 | Press **Open in WhatsApp** (on a lead whose number is real; see the note below). | WhatsApp opens with the text filled in |
| 1:22 | "Nothing is ever sent for you. A person sends it." Back in Jawab press **Mark as sent**. | **Marked as sent.** The "awaiting reply" timer stops: **Replied in …** |
| 1:30 | End. | |

Note on step 1:15: the seeded leads and the leads made by the Meta simulator have fictional phone
numbers (`+91 00000 xxxxx`), and for those the app deliberately shows **no WhatsApp link** and says
why. The phone number typed into the form in step 0:15 is whatever you typed: use one you control,
and the link then works. Do not put a stranger's number into a demo.

## If the AI does not answer: say this and keep going

The card has exactly the states below. None of them is an error page; each has a line to say.

| What the screen shows | Why | What you say |
| --- | --- | --- |
| **Analysing…** for longer than you are willing to wait on camera | Gemini is slow or the host just woke up | "The AI takes a few seconds; the lead is already in the inbox and nobody waits on it." Open the older seeded lead instead (it says **Demo data. This score comes from simple rules.**) and continue from 0:42 |
| **Not analysed yet. Today's AI limit has been reached, so this lead was not analysed.** | The daily call budget is used up | "I put a daily cap on AI calls so a demo can never run up a bill. The lead is still captured and the team can reply." Continue with **Draft a reply** only if drafts are not also refused; otherwise skip to a seeded lead |
| **Not analysed yet. The analysis could not be completed.** | The model answered something unusable twice | "If the model gives nonsense we do not use it." Owner presses **Re-run analysis** once |
| **Not analysed yet. AI analysis is not switched on for this server.** | No API key on the server | "On this server the AI is switched off; everything else works." Skip to step 4 on a seeded lead |
| **Draft a reply** answers with a message instead of a draft | The AI is busy, over its limit, or not enabled | "Drafting is optional. I can write my own." Use **Or write your own**, type a line and press **Save as a draft** (no model involved), then continue from 1:15 |
| The row never changes from **New** and no chip appears | The AI is slow and nothing else is wrong | Open the lead; it shows **Analysing…**. Use the line for the first row above |
| The row does not appear at all | The live connection is down. The line under the header says **Reconnecting…** or **Offline** | "It normally appears by itself; let me refresh." Reload the inbox |

## What this demo does not show, and you should not claim

- Meta Lead Ads are **simulated**; the **Send test lead** button in **Integrations** shows the same signed webhook path. Say "simulated" out loud if you show it.
- No analytics, cost per lead, response-time medians or shareable reports exist yet (Sprint 3).
- Numbers such as "triage takes N seconds" or "N leads per day" must come from a real measurement. None has been taken yet.
