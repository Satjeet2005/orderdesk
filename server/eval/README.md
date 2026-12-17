# Eval cases

Versioned test cases for `npm run eval`. The cases are committed before the first live run so the
questions cannot be shaped by the answers. Everything here is fictional: phone numbers are in the
reserved demo block (+91 00000 xxxxx), web addresses end in `.example`.

| File                       | Cases        | What it checks                                                                                                                |
| -------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `cases/businesses.v1.json` | 3 businesses | The knowledge text, website and display number each case is run against.                                                      |
| `cases/triage.v1.json`     | 40           | The real triage path: language, budget (exact paise), timeline bucket (after our own parser), spam.                           |
| `cases/reply.v1.json`      | 10           | Reply drafts: language and script, no invented facts, no foreign links or numbers, amounts not in the knowledge text flagged. |
| `cases/hostile.v1.json`    | 12           | Prompt-injection attempts against the real model, each with a pass condition checked in code.                                 |

Total: 62 planned model calls (40 + 10 + 12), all on the model named in the server config.

Expected values are what a careful human reads in the message, not what the code currently outputs.
Where the code's own parser disagrees with a case, the case stays and the miss is reported. Spam
cases are scored on language, `isSpam` and a score of 0 only: a budget or timeline in spam means
nothing.

To change a case, add a new version file (`*.v2.json`); do not edit a version that has been run.
