# What each check covers

This page reads out [gates.json](gates.json). Each check is about the product: what it must do, how that is checked, what was found and where the proof is.

The evidence was read at commit [`62f8604`](https://github.com/StephenSook/before-it-breaks/commit/62f8604f698534f52b07fcf0c800eaea7ec8abd7) at 2026-12-15T19:35:41Z, from the test suites, the hosted checks of [push run 49622509994](https://github.com/StephenSook/before-it-breaks/actions/runs/49622509994) and the live public site.

What the words mean:

- **PASS**: Every part of the check has evidence that was looked at.
- **FAIL**: The evidence shows the check does not hold today.
- **NOT YET**: Some parts have evidence and some do not. The missing parts are listed.
- **CANNOT VERIFY**: Evidence is claimed but could not be looked at.

A check moves to PASS only when its missing list is empty. Most are NOT YET because they need a run on an installed app, a second person, or a case the tests do not have yet. Checks about our own process are kept outside the repository, so some numbers are missing below.

Counts: PASS 2, FAIL 1, NOT YET 26, CANNOT VERIFY 0.

| Check | What it asks | Status |
|---|---|---|
| [G-01](#g-01) | The repair the product writes, applied to real app code, gives the same answer as the original code on a real Jira, and the patch applies cleanly to the untouched original | NOT YET |
| [G-02](#g-02) | The scan accounts for every file and every call | FAIL |
| [G-03](#g-03) | Every retirement date and replacement traces to its public source, with the text, the source version and when it was read | NOT YET |
| [G-04](#g-04) | Paging keeps the original answer | PASS |
| [G-05](#g-05) | SAME, DIFFERENT and NOT PROVEN mean exactly that | PASS |
| [G-06](#g-06) | A change to the code, the patch, the branch, the query, the site, the person, their permissions, the data, a rule or the time window makes the old result historical, and approval needs a fresh check | NOT YET |
| [G-07](#g-07) | Anyone can check a receipt without our app | NOT YET |
| [G-08](#g-08) | On public code we did not write, with labels frozen by hash first, the scan and the repairs are measured against a plain text search, with denominators, misses, refusals and wrong answers printed, and retuned cases kept out of the score | NOT YET |
| [G-10](#g-10) | After approval the work item and the patch can be reopened later; the item closes only after a fresh check of the shipped code and a separate press, and its status is read back from Jira | NOT YET |
| [G-13](#g-13) | On an empty or blocked site the app says what is true | NOT YET |
| [G-14](#g-14) | The answer follows the inputs | NOT YET |
| [G-16](#g-16) | The Jira page, the Rovo agent and the MCP tools give the same run, verdict and reason for the same question, a model never awards SAME, and Jira stays usable when Rovo is off | NOT YET |
| [G-18](#g-18) | A clean checkout builds every package and runs every suite with the documented runtime and lockfiles, on Linux and Windows; a missing input fails without overwriting earlier output | NOT YET |
| [G-19](#g-19) | Forge accepts the manifest, and every module, function, tool, schedule and permission in it is used by the installed app; the Rovo tag, description and keywords are present | NOT YET |
| [G-20](#g-20) | The installed app runs the tested code on real Jira data | NOT YET |
| [G-21](#g-21) | Every required check passed on the exact commit that was merged and deployed, read from GitHub's check runs for that commit, and a missing test, a wrong commit or a failed job turns the result red | NOT YET |
| [G-22](#g-22) | A large check finishes within a measured time | NOT YET |
| [G-23](#g-23) | Retries make exactly one change | NOT YET |
| [G-24](#g-24) | The daily read runs with no person present, reports each change once, survives a failed fetch, a replay and a late older event, and its metric and alert are seen to fire and recover | NOT YET |
| [G-25](#g-25) | Dates hold at the edges | NOT YET |
| [G-26](#g-26) | Each person sees and changes only what Jira lets them | NOT YET |
| [G-27](#g-27) | Code a person loads stays inside the app's boundary | NOT YET |
| [G-28](#g-28) | A person approves every write | NOT YET |
| [G-29](#g-29) | Two people can add and remove the practice items safely | NOT YET |
| [G-30](#g-30) | The repository stays fit to be public | NOT YET |
| [G-31](#g-31) | Someone new to the app finds the affected line, reads the diff, rejects or approves without retyping, and can tell advice, blocked writes and finished actions apart, on the installed page at a laptop size | NOT YET |
| [G-32](#g-32) | Every view says whether a result is live, recorded, stale, zero, capped or failed, with its date, revision and how much was checked, in the page, the chat, the tool output and the work item | NOT YET |
| [G-33](#g-33) | Every state works with a keyboard, at a narrow width and at 200 percent zoom, with focus returned, readable contrast and a text cue beside every colour | NOT YET |
| [G-34](#g-34) | After any failure the person learns what failed, who owns it, what was kept and the next step, and a retry redoes only the unfinished part | NOT YET |

## G-01

**NOT YET.** The repair the product writes, applied to real app code, gives the same answer as the original code on a real Jira, and the patch applies cleanly to the untouched original.

How it is checked: docs/runs record made from the app's own log by scripts/save-runs.mjs; `app/test/deliver-patch.test.ts`; `app/test/patch.test.ts`.

Evidence:

- docs/runs/2026-12-14.json: sample app, five checks on a real Jira board with 4,641 items, the repaired code gave the same answer 5 of 5, and the address-only edit lost the total
- app/test/deliver-patch.test.ts:15 'applies every offered patch to a clean local clone, byte for byte' (run 49622509994)
- app/test/patch.test.ts:8 'gives every repaired golden file, byte for byte, from a clean copy' (run 49622509994)

Still missing:

- The type checks and the app's own tests before and after the patch, run on the patched tree.
- The same run on a second app's real code, kept private.

Changed on 15 December: the public record uses our own sample app; a run on another app's code is kept private.

## G-02

**FAIL.** The scan accounts for every file and every call: files read, files skipped with the reason, and calls it could not resolve, listed at their lines. A scan never reports clean while something went unread.

How it is checked: `crates/bib-scan/tests/finder.rs`; `crates/bib-scan/tests/reading.rs`; `crates/bib-scan/tests/clients.rs`; scripts/study.mjs with eval/README.md.

Evidence:

- crates/bib-scan/tests/finder.rs:9 count_files_and_only_real_calls and :113 list_each_unresolved_call_once_at_its_own_line (rust-tests, run 49622509994)
- crates/bib-scan/tests/reading.rs:65 skips_explain_which_limit_or_line_stopped_the_read
- eval/README.md and docs/numbers/study.json: of 40 lines drawn from the 471 a plain text search found and the finder did not report, 17 were real calls the finder missed (passed through a helper, or picked in an if or a switch). Those calls are not listed as unresolved.

Still missing:

- Report or resolve calls that reach the address through a helper or a branch; until then a scan can miss a call without saying so.
- An independent walk of the repository reconciled against read, parsed, failed and capped files, as one assertion.

## G-03

**NOT YET.** Every retirement date and replacement traces to its public source, with the text, the source version and when it was read. A moved, edited or withdrawn notice, an unrelated date, or a failed fetch is caught and shown.

How it is checked: `app/src/watch/sources.test.ts`; `app/src/watch/index.test.ts`; `packages/catalogue/test/catalogue.test.ts`.

Evidence:

- app/src/watch/sources.test.ts:42 'does not turn search limits, a manifest change or Connect messaging into retirements'
- app/src/watch/sources.test.ts:56 'shows the edited words from deep in moreDetails when the retirement date is unchanged'
- app/src/watch/sources.test.ts:73 'sees late keys, in-place edits in the second half, date moves and withdrawals'
- app/src/watch/index.test.ts:31 'saves a changed public notice, even when a different source fails, once per site'
- packages/catalogue/test/catalogue.test.ts:39 'uses the January deadline and the right count for %s' over each board call

Still missing:

- Two sources that give different dates, shown side by side with the date each was read.
- Headers seen on real answers stored apart from the published text.

## G-04

**PASS.** Paging keeps the original answer: every key in order at 0, 49, 50, 51, 100 and over 200 items, through a full last page and the empty page after it, while missing pages, loops, repeated items, reordering, caps and an ignored offset are caught. Without proof of the end, the answer is NOT PROVEN.

How it is checked: `tests/faults/repairs.test.ts`; `tests/mock-jira/index.test.ts`; `packages/engine/test/engine.test.ts`; docs/runs (real Jira).

Evidence:

- tests/faults/repairs.test.ts:129 'checks all %i keys in order, including the final empty page after a full one' for 0, 49, 50, 51, 100 and 231 items (run 49622509994)
- tests/faults/repairs.test.ts:10 lost last page DIFFERENT; :34 order kept; :44 stuck token cut to NOT PROVEN; :87 last page counted twice; :104 offset sent instead of the token; :122 token followed after a short page
- packages/engine/test/engine.test.ts:70 'follows short pages up to the cap and stops on a missing token'
- tests/mock-jira/index.test.ts:38 walks 0 to 250 items in the same order both ways
- docs/runs/2026-12-14.json: on a real Jira our own count read 4,641 ids, none twice, 5 of 5

## G-05

**PASS.** SAME, DIFFERENT and NOT PROVEN mean exactly that: a dropped field, a swapped id or a reordered list at the same count gives DIFFERENT with the first difference; an empty, failed, partial, drifting or not comparable run gives NOT PROVEN with its reason; SAME needs a repeat.

How it is checked: `tests/faults/repairs.test.ts`; `app/test/verdicts.test.ts`; `crates/bib-core/tests/golden_verdicts.rs`; second checker in Python (tests/oracle), 16,505 cases.

Evidence:

- tests/faults/repairs.test.ts:18 changed id at equal totals gives DIFFERENT at issues[0].id; :34 reordered list DIFFERENT twice; :39 dropped field DIFFERENT; :50 another board NOT PROVEN
- app/test/verdicts.test.ts:115-160 'NOT PROVEN, each with its own reason': empty board, one page, 403, 410, 500, broken JSON, rate limit, late count, a value that can not be compared
- app/test/walk.test.ts:70 a row without an id is a failure; app/test/check.test.ts:221 one DIFFERENT among several repairs starts a new check
- second-checker 16,505 cases agree, rust golden verdicts pass (run 49622509994)
- docs/runs/2026-12-14-broken-on-purpose.json: seven repairs broken on purpose on a real Jira, none read SAME

## G-06

**NOT YET.** A change to the code, the patch, the branch, the query, the site, the person, their permissions, the data, a rule or the time window makes the old result historical, and approval needs a fresh check.

How it is checked: `app/test/deliver-work.test.ts`; `app/test/check.test.ts`; `app/test/deliver-close.test.ts`.

Evidence:

- app/test/deliver-work.test.ts:120 'refuses another person, site, space, text, old or cancelled approval and any change of inputs'
- app/test/deliver-work.test.ts:144 'recomputes the repair before sending even when the proposal itself has not changed'
- app/test/check.test.ts:117 'whose permissions changed has to start again'
- app/test/deliver-close.test.ts:13 close needs a fresh proof of the same change

Still missing:

- One case for each binding changed alone: branch, data, rule and time window.
- A batch rechecked item by item at use.
- Old and new receipt ids kept apart after a fresh check.

## G-07

**NOT YET.** Anyone can check a receipt without our app: offline, with a public key pinned apart from the checker, and any changed byte, cut, unknown key, omitted page or swapped run is refused. A valid old signature proves integrity only.

How it is checked: `crates/bib-core/tests/receipt.rs`; `web/e2e/offline.spec.ts`; `web/e2e/proof.spec.ts`; live https://beforeitbreaks.vercel.app/r and /keys.json.

Evidence:

- crates/bib-core/tests/receipt.rs:91 every_bit_and_every_cut_including_a_changed_number; :156 reject_even_signed_noncanonical_bytes; :231 unknown_signer_bad_signature_and_rotated_key
- web/e2e/offline.spec.ts:3 'check offline, then drop a removed key even on the next offline visit' (browser 320, run 49622509994)
- web/e2e/proof.spec.ts:129 change one number on the home page, then restore it
- Live, fetched 2026-12-15T19:26:53Z: home, /r, /privacy, /terms, /keys.json and /preview.png answer 200; /keys.json equals web/keys.json at 62f8604

Still missing:

- The public key pinned somewhere other than the site that serves the checker.
- A substituted run and an omitted page refused by name.
- Rebuilding the verdict from evidence: the receipt holds digests, so the checker proves integrity, not the comparison.

## G-08

**NOT YET.** On public code we did not write, with labels frozen by hash first, the scan and the repairs are measured against a plain text search, with denominators, misses, refusals and wrong answers printed, and retuned cases kept out of the score.

How it is checked: `scripts/study.mjs`; `eval/README.md`; eval/labels.sha256; `docs/numbers/study.json`.

Evidence:

- eval/README.md: 1,393 public files; finder 40 of 40 drawn calls real; text search 17 of 40 drawn lines were missed calls; 138 repairs, 80 refused; box 8 SAME, 1 DIFFERENT, 27 NOT PROVEN
- eval/labels.sha256 freezes the labels; scripts/study.test.mjs passed in run 49622509994

Still missing:

- Labels by a second, independent reader: one AI agent labelled all 80, and for 2 it saw the side.
- Repairs compared on a real Jira (the study used a pretend Jira).
- A sealed set kept apart before any retuning of the engine.

## G-10

**NOT YET.** After approval the work item and the patch can be reopened later; the item closes only after a fresh check of the shipped code and a separate press, and its status is read back from Jira.

How it is checked: `app/test/deliver-close.test.ts`; `app/test/deliver-work.test.ts`; `app/test/pull.test.ts`.

Evidence:

- app/test/deliver-close.test.ts:13 'requires an open item, a fresh proof of the same change, shipped bytes and a separate Close press'
- app/test/deliver-close.test.ts:114 reads Jira after a lost close reply without sending again; :145 needs the original target and arguments
- app/test/pull.test.ts:116 write access only after approval and a fresh repository check; :137 publishes only the checked bytes
- A work item and a pull request were opened from the app on a real Jira and on GitHub on 14 December

Still missing:

- The close path run once on a real Jira.
- An unrelated merge, a dismissed item and an unshipped branch, each staying open.

## G-13

**NOT YET.** On an empty or blocked site the app says what is true: no board, no matches, no permission, a source that cannot be read, a site under restriction, or a retired call, each with its reason and a way to try again. Sample items are made only after a press and removed by their own ids.

How it is checked: `ui/test/screens.test.tsx`; `app/test/practice.test.ts`; `app/test/retired.test.ts`; `app/src/watch/index.test.ts`.

Evidence:

- ui/test/screens.test.tsx:225 and :543 a site with no board that can test the repair
- app/test/retired.test.ts:32 a 404 or 401 says the call no longer answers
- app/src/watch/index.test.ts:31 a failing source does not stop the others
- app/test/practice.test.ts: items are made after one press and removed by their own ids (see G-29)
- On 15 December the empty-site path ran on the production app: 60 practice items, SAME ANSWER, one hidden item CAUGHT, all 60 removed

Still missing:

- All six cases run once on the installed app, with the reason and the retry shown.
- A signed, dated recorded example inside the app for a site where a live check can not run.

## G-14

**NOT YET.** The answer follows the inputs: another repository, board, filter, owner or version changes the query, the diff and the returned keys, checked on boards we did not set up.

How it is checked: `tests/faults/repairs.test.ts`; `app/test/verdicts.test.ts`; live checks on more than one site.

Evidence:

- tests/faults/repairs.test.ts:50 another board with an identical answer gives NOT PROVEN; :97 an equal total for another query is rejected
- app/test/verdicts.test.ts:63 another board, :67 a lost filter, both NOT PROVEN
- Live: a second board on a second, empty site gave SAME ANSWER on 14 and 15 December

Still missing:

- Three more non-empty boards, three rounds each, with empty and failed boards listed apart.
- A repository the app has never seen, on another site.

## G-16

**NOT YET.** The Jira page, the Rovo agent and the MCP tools give the same run, verdict and reason for the same question, a model never awards SAME, and Jira stays usable when Rovo is off.

How it is checked: `app/test/mcp.test.ts`; `app/test/app.test.ts`; live Rovo and MCP runs.

Evidence:

- app/test/mcp.test.ts:122 'answers from that exact run and account, with the same reason and numbers as the page'
- app/test/mcp.test.ts:38, :52, :76 extra fields, bad fields and instructions in names refused
- app/test/app.test.ts:196 the read-only question is shared with the two tools of the Jira agent

Still missing:

- Three fresh chats per path compared with the page for run id, verdict and reason.
- Rovo turned off and model access used up while the Jira page keeps working.

## G-18

**NOT YET.** A clean checkout builds every package and runs every suite with the documented runtime and lockfiles, on Linux and Windows; a missing input fails without overwriting earlier output.

How it is checked: .github/workflows/checks.yml (npm ci, then node scripts/gate.mjs heavy on ubuntu-24.04); node scripts/gate.mjs light on Windows; gate.config.json floors.

Evidence:

- Push run 49622509994 on ubuntu-24.04 at 62f8604: npm ci, then the heavy checks PASSED 17 checks with every floor in gate.config.json met
- On Windows at 62f8604 on 15 December only the numbers (87) and private-words (568 files) checks were run in this pass

Still missing:

- README says Node 22.12 or newer, while package.json engines says 22.23.4 or newer: one of them is wrong.
- A heavy run on Windows.
- Outputs made twice and compared; a missing input shown to fail without overwriting.

## G-19

**NOT YET.** Forge accepts the manifest, and every module, function, tool, schedule and permission in it is used by the installed app; the Rovo tag, description and keywords are present.

How it is checked: forge lint in the push hook on this PC; `app/test/app.test.ts`; `app/manifest.yml`.

Evidence:

- app/test/app.test.ts:180 'points only at functions, resources and tools that exist'; :218, :230, :271 permissions match docs/permissions.md; :245 agent tool limits
- app/manifest.yml: app.rovo has tag, description and keywords
- The hosted run says forge-lint 'not run here' (it needs a sign-in); it runs in the push hook on this PC
- Found: module background-work runs a function that only logs 'not built' (app/src/queue/index.ts:4); its removal is in progress

Still missing:

- The installed app's modules, scopes, handlers, tools and schedules compared with this list.
- Each panel opened and each action run on the installed app.

## G-20

**NOT YET.** The installed app runs the tested code on real Jira data: one run is traced from the page through storage and the receipt to Jira's own read-back, and a missing required field is refused out loud.

How it is checked: docs/live-facts.md (real answers, recorded); docs/runs; `app/test/metrics-live.test.ts`.

Evidence:

- docs/live-facts.md and docs/runs hold real Jira answers and runs; the tests replay real answer shapes from tests/mock-jira

Still missing:

- One run traced end to end by invocation id: page, storage, receipt, work item, Jira read-back.
- A required field removed on the installed path and the refusal seen.

## G-21

**NOT YET.** Every required check passed on the exact commit that was merged and deployed, read from GitHub's check runs for that commit, and a missing test, a wrong commit or a failed job turns the result red.

How it is checked: gh api repos/StephenSook/before-it-breaks/commits/<sha>/check-runs; .github/workflows/checks.yml gate job; `scripts/gate.test.mjs`.

Evidence:

- 62f8604 (main): 4 check runs, all success (heavy checks, browser tests, gate, Socket); push run 49622509994 success
- 316a1fa (the commit our notes say production runs): 4 check runs, 0 not success; push run 49601828548 success
- .github/workflows/checks.yml:130-142: the gate job fails unless every other job succeeded
- scripts/gate.test.mjs:177 fewer tests than the floor fails; :495 a failing browser test fails; :513 a part run is never saved as a full one

Still missing:

- Forge does not show which commit is deployed (build tag N/A), so the production commit comes from our notes.
- Production runs an older commit than main.
- An independent review of the whole tree before the freeze.

## G-22

**NOT YET.** A large check finishes within a measured time: five rounds on the large board under 20 seconds each, each step under Forge's time limits, with progress, bounded retries and a final state for every job, also when jobs overlap, quota runs out or a step times out.

How it is checked: `docs/runs/2026-12-14.json`; `app/test/budget.test.ts`; `app/test/limits.test.ts`; `app/test/used-up.test.ts`; `app/test/after-end.test.ts`.

Evidence:

- docs/runs/2026-12-14.json: five checks on a board with 4,641 items took 11.8 to 15.1 seconds each
- app/test/after-end.test.ts:48 a lock of a function that died holds for its time and is over after twice that
- tests/mock-jira/index.test.ts:176 and :188 rate limit and slow answers

Still missing:

- Peak memory for each round.
- Overlapping checks, restart and cancellation, each ending in a named final state.
- The background queue is being removed, so long work runs in steps; a measured case for the longest step.

## G-23

**NOT YET.** Retries make exactly one change: two presses, a lost reply, a crash between steps or an uncertain answer never make a second item or pull request, and Jira is read back to settle what happened.

How it is checked: `app/test/deliver-work.test.ts`; `app/test/deliver-close.test.ts`; `app/test/pull.test.ts`; `app/test/practice.test.ts`.

Evidence:

- app/test/deliver-work.test.ts:168 crash before dispatch; :212 no repeat after an uncertain 500, 503 or 201; :259 keeps the new key through failed saves; :337 no second item when Jira gave no clear answer; :453 two claims across a minute
- app/test/deliver-close.test.ts:89 close presses serialized; :114 lost close reply read back
- app/test/pull.test.ts:177 stops on a mid-flight move, edit or remove; :188 lost replies reconciled by branch; :203
- app/test/practice.test.ts:473 two windows add 60 and not 120

Still missing:

- A late search index and a duplicate found only on the second page of the lookup.
- One interrupted write on a real Jira.

## G-24

**NOT YET.** The daily read runs with no person present, reports each change once, survives a failed fetch, a replay and a late older event, and its metric and alert are seen to fire and recover.

How it is checked: `app/src/watch/daily.test.ts`; `app/src/watch/index.test.ts`; Forge console metrics and alert.

Evidence:

- app/src/watch/daily.test.ts:31 'follows offsets to the end, records the observation and handles another run and a late event'; :78; :88; :140 stops before the outside call limit
- app/src/watch/index.test.ts:31 once per site; :59 unknown ids refused before the lock
- packages/catalogue/test/quiet.test.ts:4 warns once per change
- Five custom metrics and an alert rule are set up in the developer console

Still missing:

- A scheduled run seen in the Forge log with no person signed in.
- The alert seen to fire once and recover.

## G-25

**NOT YET.** Dates hold at the edges: one second before, at and after 30 January 2027 00:00 UTC, in other time zones and across month and year ends, with a moved or withdrawn date, and seen, scheduled, expired and removed times kept apart.

How it is checked: `ui/test/date.test.tsx`; `crates/bib-core/tests/own_rows.rs`; `app/test/call-only.test.ts`; `app/src/watch/sources.test.ts`.

Evidence:

- ui/test/date.test.tsx:23-45 UTC and New York, one second before and at the start of 30 January
- crates/bib-core/tests/own_rows.rs:770-790 dates one second apart around 30 January are part of the answer
- app/test/call-only.test.ts:89 switched off at 00:00:01 UTC
- app/src/watch/sources.test.ts:73 date moves and withdrawals

Still missing:

- Pacific time.
- A year end.
- One test that keeps seen, scheduled, expired and actual removal times apart.

## G-26

**NOT YET.** Each person sees and changes only what Jira lets them: reads run as the person, a check sends only GET requests plus two read-only POSTs, and a denied or removed person gets a plain refusal in the page, in Rovo and through MCP.

How it is checked: `tests/faults/repairs.test.ts`; `scripts/live-facts/live-facts.test.mjs`; `app/test/door.test.ts`; `app/test/app.test.ts`.

Evidence:

- tests/faults/repairs.test.ts:68 'cannot use the app to keep reading when the user loses access'; :58 never proves the app answer from a matching user answer
- scripts/live-facts/live-facts.test.mjs:6 'lets a GET and the two read-only POSTs through'
- app/test/door.test.ts:216 told apart from a permission the app lacks
- app/test/app.test.ts:218, :230, :271 Jira only, no unused permission, permissions match docs/permissions.md

Still missing:

- A normal member and then a member with board access removed, on a real site.
- The same refusals seen through Rovo and MCP.

Changed on 15 December: two read-only POST requests are allowed, because Jira's new search and count calls use POST and change nothing.

## G-27

**NOT YET.** Code a person loads stays inside the app's boundary: folder files go to Atlassian's storage for the run and are deleted after; logs, work items, receipts and tool answers hold no file text.

How it is checked: `app/test/check.test.ts`; `app/test/practice.test.ts`; `app/test/deliver-work.test.ts`; `docs/permissions.md`.

Evidence:

- app/test/check.test.ts:296 'no line of the log, and nothing in storage after the end, holds a person, a key or a title'
- app/test/practice.test.ts:855 and app/test/deliver-work.test.ts:15 logs hold no private text
- app/test/deliver-document.test.ts:46 repository text stays inert in documents

Still missing:

- One harmless marker string traced through parsing, tool answers, logs, storage, work items and exports, found nowhere outside the boundary.
- Deletion after the stated time seen on the installed app.

Changed on 15 December: code from a folder is read in Atlassian's cloud for the run and deleted afterwards, instead of never leaving the maker's computer.

## G-28

**NOT YET.** A person approves every write: the exact preview, revision, destination and action. An agent cannot approve. A stale, changed, repeated or cancelled proposal writes nothing, and closing needs its own press.

How it is checked: `tests/faults/repairs.test.ts`; `app/test/deliver-work.test.ts`; `app/test/pull.test.ts`; `app/test/deliver-close.test.ts`.

Evidence:

- tests/faults/repairs.test.ts:144 nothing written on an expired approval, one write after a fresh one
- app/test/deliver-work.test.ts:120 refuses another person, site, space, text, old or cancelled approval and any change of inputs; :185
- app/test/pull.test.ts:487 'takes only a proof id from the agent and leaves approval to the owner on the page'; :116; :137; :241 refuses extra code
- app/test/deliver-close.test.ts:13 a separate Close press
- app/test/github-app.test.ts:40 removal of the GitHub app gives a plain reason

Still missing:

- Editing a proposal before approval.
- The same refusals in the Rovo and MCP paths on the installed app.

## G-29

**NOT YET.** Two people can add and remove the practice items safely: only untouched items the app made are removed, touched ones are named and kept, nobody is notified, and practice runs stay out of counts of real use.

How it is checked: `app/test/practice.test.ts`; `app/test/metrics.test.ts`; live practice run.

Evidence:

- app/test/practice.test.ts:473 and :480 two windows add 60 and not 120; :534 a touched item is kept and named; :547; :556; :622 two people never touch each other's items; :272 items made with nobody on them
- On 15 December, 60 items were made and all 60 removed on the production app

Still missing:

- Live checks on the sample app are counted in the console metrics (app/src/proof/check.ts:774); only simulated and broken-on-purpose checks are left out (app/test/metrics.test.ts:55-70). Decide whether sample checks should count.
- A cleanup preview by run id.

## G-30

**NOT YET.** The repository stays fit to be public: the secret scan over all history, the private-word scan before each push and a licence check of what we ship all pass, on every push.

How it is checked: node scripts/gate.mjs (secrets, private-words, banned-characters); push hook on this PC; LICENSE.

Evidence:

- Run 49622509994: secrets ok over 788 commits, banned-characters ok over 565 files, npm-audit ok over 652 packages (15 known advisories, all through Atlassian's own packages)
- Private-word scan on this PC at 62f8604 on 15 December: 568 files, ok (the hosted run prints 'not run here', never ok)
- scripts/gate.test.mjs:212 planted key, :268 private word in a file, message, old commit and branch name, :408 a missing private list stops the run
- LICENSE: Apache-2.0

Still missing:

- A licence check of dependencies.
- The private-word scan runs only on this PC, so it relies on the push hook.

Changed on 15 December: the repository is public, so these scans run on every push instead of once before release.

## G-31

**NOT YET.** Someone new to the app finds the affected line, reads the diff, rejects or approves without retyping, and can tell advice, blocked writes and finished actions apart, on the installed page at a laptop size.

How it is checked: `ui/e2e/journey.spec.ts`; a person new to the app.

Evidence:

- ui/e2e/journey.spec.ts:23 one press to three answers with the keyboard only; :37 the whole path of a person's own app with the keyboard only; :194 Details opens and closes and gives focus back

Still missing:

- A person new to the app doing the walkthrough on the installed page.

## G-32

**NOT YET.** Every view says whether a result is live, recorded, stale, zero, capped or failed, with its date, revision and how much was checked, in the page, the chat, the tool output and the work item.

How it is checked: `app/test/mcp.test.ts`; `app/test/deliver-panel.test.ts`; `web/e2e/proof.spec.ts`; `ui/test/labels.test.tsx`.

Evidence:

- app/test/mcp.test.ts:260 a simulated check says so while it runs and after
- app/test/deliver-panel.test.ts:169 never shows a simulated check, a broken-on-purpose repair or another input
- app/test/deliver-work.test.ts:476 no simulated check goes into a work item
- web/e2e/proof.spec.ts:31 the home page checks the recorded receipt and shows what it signed; :200 an unconfirmed receipt shows no number

Still missing:

- One review of all states side by side in the page, chat, tool output and work item.

## G-33

**NOT YET.** Every state works with a keyboard, at a narrow width and at 200 percent zoom, with focus returned, readable contrast and a text cue beside every colour.

How it is checked: `ui/e2e/journey.spec.ts`; `ui/e2e/interaction.spec.ts`; `ui/e2e/colour.spec.ts`; `web/e2e/receipt.spec.ts`.

Evidence:

- ui/e2e/journey.spec.ts:23, :37 keyboard only; :194 focus returns; :227 still with and without reduced motion
- ui/e2e/interaction.spec.ts:17 a short zoomed frame can scroll to every answer
- web/e2e/receipt.spec.ts:170 a wrong count has a cross, not red alone; :239 every outcome at phone and desktop widths

Still missing:

- 200 percent zoom on every installed state.
- Screen reader announcements checked.

## G-34

**NOT YET.** After any failure the person learns what failed, who owns it, what was kept and the next step, and a retry redoes only the unfinished part.

How it is checked: `ui/test/flow.test.ts`; `app/src/resolvers/filters.test.ts`; `app/test/deliver-work.test.ts`.

Evidence:

- ui/test/flow.test.ts:471 a refusal with its fixed sentence; :487 the backend's sentence for a repository it could not read
- app/src/resolvers/filters.test.ts:114 keeps what it read when a later page fails; :152 one plain sentence when the first page fails
- app/test/deliver-work.test.ts:154 reports a changed, failed or lost write without claiming no write; :192 a new preview right after a refusal
- A site under restriction is named in plain words instead of a wrong reason (added 15 December)

Still missing:

- Each failure forced once on the installed app in a test project: denied read, timeout, partial page, failed comment, lost save.
