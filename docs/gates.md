# What each check covers

This page reads out [gates.json](gates.json). Each check is about the product: what it must do, how that is checked, what was found and where the proof is.

The evidence was read at commit [`15e3243`](https://github.com/StephenSook/before-it-breaks/commit/15e3243466fe85ae984479306ed651c353091a3d) at 2026-12-18T09:44:04Z.
The [main push run 50258544424](https://github.com/StephenSook/before-it-breaks/actions/runs/50258544424) tested that commit. The latest recorded production build used `ae278fd`.
The [live run note](runs/2026-12-18.md) was added in `f842923`.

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

How it is checked: `scripts/save-runs.mjs`; `docs/runs/2026-12-14.json`; `app/test/deliver-patch.test.ts`; `app/test/patch.test.ts`; `app/test/check-pull.test.ts`; `docs/runs/2026-12-18.md`.

Evidence:

- docs/runs/2026-12-14.json records five matches on the 4,641-item backlog. The address change alone differed every time.
- app/test/deliver-patch.test.ts:15 applies the patches to a clean clone and compares every file byte for byte.
- app/test/patch.test.ts:8 checks clean copies. Line 20 applies the engine's patch to the sample app.
- docs/runs/2026-12-18.md:8 and :46 record SAME ANSWER on new free sites at 62 and 63 items.
- app/test/check-pull.test.ts:79 checks the submitted code without generating a repair. The live pull requests test existing fixes.

Still missing:

- Type checks and the app's own tests before and after applying the patch.
- The same patch and live comparison on a second app's code, kept private.

Changed on 15 December: the public record uses our own sample app; a run on another app's code is kept private.

## G-02

**FAIL.** The scan accounts for every file and every call: files read, files skipped with the reason, and calls it could not resolve, listed at their lines. A scan never reports clean while something went unread.

How it is checked: `crates/bib-scan/tests/finder.rs`; `crates/bib-scan/tests/reading.rs`; `crates/bib-scan/tests/clients.rs`; `scripts/study.mjs`; `eval/README.md`; `crates/bib-scan/tests/golden_repairs.rs`; `docs/numbers/study.json`.

Evidence:

- crates/bib-scan/tests/finder.rs:42 counts files and calls. Line 146 lists each unresolved call once at its line.
- crates/bib-scan/tests/reading.rs:65 gives the reason for each skipped read.
- crates/bib-scan/tests/clients.rs:400, :427 and :454 cover one local helper and branches.
- Pull request #88 covers a variable sprint id in crates/bib-scan/tests/finder.rs:9. crates/bib-scan/tests/golden_repairs.rs:32 checks the reasons for refusing two page loops.
- eval/README.md:25-36 reports 136 calls and 350 warnings on 279 held-out files at cd8e3fd. All 40 sampled calls were real.
- eval/README.md:33-36 reports real requests on 11 of 40 sampled unreported lines. Six were in files with no findings.
- README.md:75 warns that a helper passing an address to another function can still hide a call.

Still missing:

- Report or resolve the missed calls, including the ones in files with no findings.
- Compare an independent file list with the files read, parsed, failed or cut short.

## G-03

**NOT YET.** Every retirement date and replacement traces to its public source, with the text, the source version and when it was read. A moved, edited or withdrawn notice, an unrelated date, or a failed fetch is caught and shown.

How it is checked: `app/src/watch/sources.test.ts`; `app/src/watch/index.test.ts`; `packages/catalogue/test/catalogue.test.ts`; `docs/live-facts.md`; `web/e2e/home.spec.ts`; `docs/runs/2026-12-18.md`; `ui/test/screens.test.tsx`; `web/old-call.ts`.

Evidence:

- packages/catalogue/test/catalogue.test.ts:39 checks the date and replacement for board calls. Line 90 compares a workflow header with both published dates.
- docs/live-facts.md:171-181 lists the shutdown headers seen on five of eight old calls. The other three were not read.
- app/src/watch/sources.test.ts:43 excludes unrelated dates. Lines 57, 79 and 96 cover conflicts, edits, moves and withdrawals.
- app/src/watch/index.test.ts:31 saves a change when another source fails.
- ui/test/screens.test.tsx:1720 and :1735 show the source, changed words and dates, including conflicts.
- Pull request #84 separates a reply from a retirement date. web/old-call.ts:17-18 requires the login text with 401 and treats 410 as gone. web/e2e/home.spec.ts:27 checks the displayed line.
- docs/runs/2026-12-18.md:62 records the public 401 with the login text.

Still missing:

- Trace every replacement and date to the exact source version, words and read time.
- Check the remaining live headers separately from the published text and show a failed fetch on the installed page.

## G-04

**PASS.** Paging keeps the original answer: every key in order at 0, 49, 50, 51, 100 and over 200 items, through a full last page and the empty page after it, while missing pages, loops, repeated items, reordering, caps and an ignored offset are caught. Without proof of the end, the answer is NOT PROVEN.

How it is checked: `tests/faults/repairs.test.ts`; `tests/mock-jira/index.test.ts`; `packages/engine/test/engine.test.ts`; `docs/live-facts.md`; `tests/golden/verdicts.json`; `app/test/walk.test.ts`; `crates/bib-core/tests/golden_verdicts.rs`; `docs/runs/2026-12-18.md`.

Evidence:

- tests/faults/repairs.test.ts:129 checks every key in order at 0, 49, 50, 51, 100 and 231 items, including the empty read after a full page.
- At 0, 49 and 50 items the keys match. tests/faults/repairs.test.ts:136 still reports need-not-tested because the original fits on one page.
- tests/mock-jira/index.test.ts:38 compares the ids in order through 250 items.
- docs/live-facts.md:237-245 records a full page followed by an empty last page on Jira.
- tests/faults/repairs.test.ts:10, :34 and :87 catch a lost page, reversed order and a repeated last page as DIFFERENT.
- tests/faults/repairs.test.ts:44 and :104 stop a stuck token and an ignored offset at the call limit with NOT PROVEN.
- tests/faults/repairs.test.ts:122 follows the token after a short page.
- packages/engine/test/engine.test.ts:70-86 respects a 300-item cap on a 400-item list and stops if the next token is missing.
- app/test/walk.test.ts:46-57 rejects a repeated id and a page without a token or end marker.
- tests/golden/verdicts.json:1078-1090 and :1110-1122 expect NOT PROVEN for a count with no end marker or a repeated id.
- crates/bib-core/tests/golden_verdicts.rs:29 checks those results against the engine. Push run 50258544424 passed the Rust and unit tests.
- docs/runs/2026-12-18.md:28-31 records the lost total on #4, the matching 67 on #5 and the hidden item caught at 66.

## G-05

**PASS.** SAME, DIFFERENT and NOT PROVEN mean exactly that: a dropped field, a swapped id or a reordered list at the same count gives DIFFERENT with the first difference; an empty, failed, partial, drifting or not comparable run gives NOT PROVEN with its reason; SAME needs a repeat.

How it is checked: `tests/faults/repairs.test.ts`; `app/test/verdicts.test.ts`; `crates/bib-core/tests/golden_verdicts.rs`; `tests/golden/verdicts.json`; `crates/bib-core/src/verdict.rs`; `tests/oracle/test_verdict.py`; `docs/runs/2026-12-14-broken-on-purpose.json`; `app/test/check.test.ts`; `app/test/walk.test.ts`; `docs/runs/2026-12-18.md`; `tests/oracle/verdict.py`.

Evidence:

- tests/faults/repairs.test.ts:18 changes one id with all totals equal. DIFFERENT points to issues[0].id.
- tests/faults/repairs.test.ts:39 drops one field. DIFFERENT names the missing field, expand.
- app/test/verdicts.test.ts:50-61 checks the first difference after two mismatches. Reversing the list gives DIFFERENT at keys[0].
- app/test/verdicts.test.ts:129-156 checks NOT PROVEN and the reason for an empty board, a partial or failed read, an incomparable value or a difference seen once.
- app/test/check.test.ts:16-20 gives NOT PROVEN with data-moved when the board changes. app/test/walk.test.ts:63 rejects a failed middle page.
- crates/bib-core/src/verdict.rs:76, :136 and :304-326 require three matching reads of the original for SAME. The repair must match, cover the case and catch the hidden change.
- tests/golden/verdicts.json:299-310 and :314-325 expect NOT PROVEN if either repeat is missing. crates/bib-core/tests/golden_verdicts.rs:29 checks both cases.
- tests/oracle/verdict.py:136-148 requires two matching reads of a differing repair for DIFFERENT. A single mismatch gives NOT PROVEN.
- tests/faults/repairs.test.ts:139 checks SAME when the full repair catches both losses.
- Push run 50258544424 passed 16,505 second checks. tests/oracle/test_verdict.py:135-143 compares the engine with the Python verdict.
- docs/runs/2026-12-14-broken-on-purpose.json records six DIFFERENT and one NOT PROVEN for the seven broken repairs.
- docs/runs/2026-12-18.md:28-33 records DIFFERENT for #4 and SAME for #5 on the same board.

## G-06

**NOT YET.** A change to the code, the patch, the branch, the query, the site, the person, their permissions, the data, a rule or the time window makes the old result historical, and approval needs a fresh check.

How it is checked: `app/test/deliver-work.test.ts`; `app/test/check.test.ts`; `app/test/deliver-close.test.ts`; `app/test/mcp.test.ts`; `app/test/limits.test.ts`.

Evidence:

- app/test/deliver-close.test.ts:92-146 changes code, patch, branch, query, arguments, data, item, rule, version, site, person, permissions and time one at a time. Each blocks closing. Both receipts remain after a fresh check.
- app/test/check.test.ts:117 requires a restart after permissions change. Line 210 flags a change to the code, patch, input or person.
- app/test/deliver-work.test.ts:120 and :144 reject stale approval and recompute the repair before sending it.
- app/test/mcp.test.ts:154 checks separate decisions on two proposals. app/test/limits.test.ts:114 counts overlapping proposals once.

Still missing:

- Change one entry in a batch and check each entry again at the time of use.

## G-07

**NOT YET.** Anyone can check a receipt without our app: offline, with a public key pinned apart from the checker, and any changed byte, cut, unknown key, omitted page or swapped run is refused. A valid old signature proves integrity only.

How it is checked: `crates/bib-core/tests/receipt.rs`; `web/e2e/offline.spec.ts`; `web/e2e/proof.spec.ts`; live https://beforeitbreaks.vercel.app/r and /keys.json; `web/e2e/proof-set.spec.ts`; `scripts/key-fingerprints.test.mjs`; `docs/runs/2026-12-18.md`; `web/tests/receipt.test.ts`; `web/e2e/receipt.spec.ts`.

Evidence:

- web/e2e/offline.spec.ts:3 checks a receipt offline and rejects a removed key on the next offline visit.
- On 18 December at 09:35 UTC the public [/r](https://beforeitbreaks.vercel.app/r) served the receipt checker. The public [keys](https://beforeitbreaks.vercel.app/keys.json) matched web/keys.json.
- web/tests/receipt.test.ts:252 runs the checker offline with a pinned key and rejects the wrong key and a cut file.
- scripts/key-fingerprints.test.mjs:12 compares the keys with the fingerprints published separately in SECURITY.md:24.
- crates/bib-core/tests/receipt.rs:160 tests every bit and cut. Lines 217 and 358 reject a swapped run and an unknown key.
- crates/bib-core/tests/receipt.rs:239-258 subtracts a page from the signed count. The receipt stores only the count.
- crates/bib-core/tests/receipt.rs:319 rejects conflicting signed fields. web/e2e/receipt.spec.ts:76 shows an old receipt's date and age.
- web/e2e/proof.spec.ts:129 changes a count and restores it. docs/runs/2026-12-18.md:32-33 records a checked #5 receipt and a broken copy one character off.
- Pull request #87 added the third receipt. web/e2e/proof-set.spec.ts:5 verifies matching source and repair hashes on three distinct sites.
- docs/runs/2026-12-18.md:47-48 records the browser checking the three production signatures.

Still missing:

- Rebuild the comparison from the original evidence. The signed hashes establish integrity but cannot replay the pages or prove the result still holds.

## G-08

**NOT YET.** On public code we did not write, with labels frozen by hash first, the scan and the repairs are measured against a plain text search, with denominators, misses, refusals and wrong answers printed, and retuned cases kept out of the score.

How it is checked: `scripts/study.mjs`; `eval/README.md`; `eval/labels.sha256`; `docs/numbers/study.json`; `eval/holdout.sha256`; `eval/recall.sha256`; `scripts/study.test.mjs`.

Evidence:

- docs/numbers/study.json:2-23 dates the study to 18 December at cd8e3fd. Its seal matches eval/holdout.sha256.
- scripts/study.mjs:450-465 checks the frozen labels and the draw. scripts/study.test.mjs:105, :124 and :201 reject a changed set or labels and exclude the original cards.
- The label hashes in docs/numbers/study.json:177-178 and :213-214 match eval/recall.sha256.
- eval/README.md:9-17 says the team saw earlier results while changing the finder. The 18 December score uses the same held-out files and the 16 December draw.
- eval/README.md:25-36 separates 1,114 development files from 279 held out. Plain text search found 275 held-out lines, 136 unreported. All 40 sampled calls were real. Of 40 sampled unreported lines, 11 led to requests.
- eval/README.md:37-43 shows 27 held-out repairs and 12 refusals. Of the 27, two matched, none differed, two were unproven, three were refused by the box and 20 did not run.
- eval/README.md:51-55 reports 155 repairs and 63 refusals across both sets. The one DIFFERENT result was in development on mock Jira.

Still missing:

- Score a fresh set that excludes cases used for tuning. The published counts do not identify which cases informed changes.
- A second independent reader for the labels and a real Jira comparison for the study repairs.

## G-10

**NOT YET.** After approval the work item and the patch can be reopened later; the item closes only after a fresh check of the shipped code and a separate press, and its status is read back from Jira.

How it is checked: `app/test/deliver-close.test.ts`; `app/test/deliver-work.test.ts`; `app/test/pull.test.ts`; `docs/runs/2026-12-18.md`.

Evidence:

- app/test/deliver-work.test.ts:15 previews the destination, saves the key and reads the item back.
- app/test/deliver-close.test.ts:15-71 reopens the item and rejects stale proof, a draft revision and extra or skipped code. Closing takes a separate press.
- app/test/deliver-close.test.ts:173 reads Jira after a lost reply. Line 204 checks the original target and arguments.
- app/test/pull.test.ts:230 finds the open patch again. Lines 354-411 check merged files and close the sample item in a test.
- docs/runs/2026-12-18.md:11-13 records a real work item, receipt card and panel.

Still missing:

- Reopen the item and patch later, then close and read back the shipped change on real Jira.
- Show that an unrelated merge, a dismissed item and an unshipped branch each leave the item open.

## G-13

**NOT YET.** On an empty or blocked site the app says what is true: no board, no matches, no permission, a source that cannot be read, a site under restriction, or a retired call, each with its reason and a way to try again. Sample items are made only after a press and removed by their own ids.

How it is checked: `ui/test/screens.test.tsx`; `app/test/practice.test.ts`; `app/test/retired.test.ts`; `app/src/watch/index.test.ts`; `docs/runs/2026-12-18.md`; `app/test/repositories.test.ts`; `ui/test/flow.test.ts`.

Evidence:

- ui/test/screens.test.tsx:718, :1129 and :1190 distinguish no board, missing permission and a board the person cannot open.
- app/test/repositories.test.ts:124 separates an unreadable repository from no matches. app/src/watch/index.test.ts:31 handles a failed source.
- app/test/practice.test.ts:1087 and :1095 explain restrictions. app/test/retired.test.ts:20-49 distinguishes retirement from a blocked read.
- app/test/retired.test.ts:144 keeps the earlier signed result and date after a 410 and a reload.
- ui/test/flow.test.ts:330 makes nothing before the press. app/test/practice.test.ts:735 removes the batch by id.
- docs/runs/2026-12-18.md:7-14 and :44-49 record practice setup and removal on free sites.
- docs/runs/2026-12-18.md:51-58 records the filtered board that never finished and the fix in #85.
- app/test/practice.test.ts:285, :305 and :378 cover a visible board, a replacement count and a stop with cleanup. Lines 393 and 403 cover slow counts in #87.

Still missing:

- See the reason and retry on the installed app for no board, no matches, denied access, failed source, restricted site and retired call.
- Check the dated, signed example on the installed page when a live check cannot run.

## G-14

**NOT YET.** The answer follows the inputs: another repository, board, filter, owner or version changes the query, the diff and the returned keys, checked on boards we did not set up.

How it is checked: `tests/faults/repairs.test.ts`; `app/test/verdicts.test.ts`; live checks on more than one site; `app/test/repositories.test.ts`; `web/e2e/proof-set.spec.ts`; `docs/runs/2026-12-18.md`.

Evidence:

- tests/faults/repairs.test.ts:50 and :97 reject the wrong board or query at equal totals. app/test/verdicts.test.ts:67 checks a dropped filter.
- Pull request #83 lists public repositories by latest push in app/test/repositories.test.ts:34. Line 105 checks the earliest date and commit.
- docs/runs/2026-12-18.md:39-40 records 30 repositories listed, 7 forks or archives skipped and two retiring calls in each of the two named results.
- docs/runs/2026-12-18.md:22-32 compares #4 and #5 on one 67-item board. Only the version that pages matched.
- web/e2e/proof-set.spec.ts:5-33 checks one repair on three sites with 4,641, 60 and 63 items. These are separate from the 62-item run.

Still missing:

- Three rounds on each of three more non-empty boards we did not set up. List empty and failed boards separately.
- Use a new repository on another site and compare the query, diff and returned keys as each input changes.

## G-16

**NOT YET.** The Jira page, the Rovo agent and the MCP tools give the same run, verdict and reason for the same question, a model never awards SAME, and Jira stays usable when Rovo is off.

How it is checked: `app/test/mcp.test.ts`; `app/test/app.test.ts`; Live MCP calls and comparison with Rovo; `docs/runs/2026-12-16-mcp.md`.

Evidence:

- app/test/app.test.ts:197 connects the Jira agent to next-breaks and get-proof.
- app/test/mcp.test.ts:123 checks the run id, account, verdict, reason and count against the page. It refuses a changed result.
- app/test/mcp.test.ts:38, :52 and :76 refuse extra fields, bad inputs and code.
- docs/runs/2026-12-16-mcp.md:5-8 records six listed tools. Five answered on d7a16ed. On edfa9cb, get-proof returned SAME ANSWER for the id from next-breaks.
- The client used MCP-Protocol-Version 2025-03-26. The gateway refused a newer header before the app received the request.

Still missing:

- Compare three fresh chats per path with the page for run id, verdict and reason. Confirm the model cannot award SAME.
- Use the installed Jira page with Rovo off and again with model access used up.

## G-18

**NOT YET.** A clean checkout builds every package and runs every suite with the documented runtime and lockfiles, on Linux and Windows; a missing input fails without overwriting earlier output.

How it is checked: `.github/workflows/checks.yml`; `gate.config.json`; `scripts/lib/checks.mjs`; `scripts/study.test.mjs`; Local Windows checks; `README.md`; `package.json`.

Evidence:

- Run 50258544424 used Ubuntu 24.04, Node 24 and npm ci on 15e3243. The heavy job passed 17 checks, including one build, 3,213 unit tests, 144 Rust tests and 385 browser tests.
- gate.config.json:6-24 sets the minimum counts. The hosted run did not run private-words or forge-lint.
- README.md:87 and package.json:8 agree on Node 22.23.4 or newer. scripts/lib/checks.mjs:321 builds the locked Rust target and workspaces with a build script.
- scripts/study.test.mjs:134-138 checks the error and exit code for missing input. It does not compare an earlier output file.
- On Windows, 649 tests in 16 files passed with one worker in scripts and tests. The selected numbers, private-words, banned-characters and commit-messages checks passed.

Still missing:

- Build every package and run the full suite from a clean Windows checkout. Verify the checks left out of the hosted run.
- Compare two builds and show that missing input fails without changing existing output.

## G-19

**NOT YET.** Forge accepts the manifest, and every module, function, tool, schedule and permission in it is used by the installed app; the Rovo tag, description and keywords are present.

How it is checked: `app/manifest.yml`; `app/test/app.test.ts`; `scripts/deploy.mjs`; `scripts/lib/pre-push.mjs`; `docs/runs/2026-12-16-mcp.md`; `docs/runs/2026-12-18.md`.

Evidence:

- app/manifest.yml:28-31 schedules the daily read. Lines 215-224 give the Rovo tag, description and keywords.
- app/test/app.test.ts:110, :181 and :197 check the built files, handlers, resources and tool lists. Lines 219, 231, 246 and 272 check permissions and limits.
- docs/runs/2026-12-18.md:12-17 records the smart link, Teamwork Graph panel and MCP listing. docs/runs/2026-12-16-mcp.md:7 names the tools that answered across two builds.
- scripts/deploy.mjs:222-240 runs Forge lint before deployment. Hosted run 50258544424 did not run it. scripts/lib/pre-push.mjs:12 leaves it out of the push hook.

Still missing:

- Verify Forge lint on the build under review.
- Match every installed module, handler, permission, schedule and tool to its use. Open each panel and run each action.

## G-20

**NOT YET.** The installed app runs the tested code on real Jira data: one run is traced from the page through storage and the receipt to Jira's own read-back, and a missing required field is refused out loud.

How it is checked: docs/live-facts.md (real answers, recorded); `docs/runs`; `app/test/metrics-live.test.ts`; `app/test/deliver-work.test.ts`; `docs/runs/2026-12-18.md`.

Evidence:

- docs/live-facts.md:41-49 and :197-201 record Jira counts and item comparisons. docs/runs/2026-12-14.json identifies each check by its short proof id.
- docs/runs/2026-12-18.md:8-13 connects a 62-item result to the receipt, work item, smart link and Teamwork Graph panel on d7a16ed.
- app/test/deliver-work.test.ts:15 checks the saved key and read-back. Lines 365-389 refuse a proposal when the only available type requires a team.
- app/test/metrics-live.test.ts:11-21 checks counter names with a stand-in for Forge. It cannot trace a live request.

Still missing:

- Trace one invocation id from page to storage, receipt, work item and Jira read-back on the same build.
- Remove a required field on the installed path and observe the refusal.

## G-21

**NOT YET.** Every required check passed on the exact commit that was merged and deployed, read from GitHub's check runs for that commit, and a missing test, a wrong commit or a failed job turns the result red.

How it is checked: `gh api repos/StephenSook/before-it-breaks/commits/15e3243466fe85ae984479306ed651c353091a3d/check-runs`; `.github/workflows/checks.yml`; `scripts/gate.test.mjs`; `scripts/deploy.test.mjs`; `docs/runs/2026-12-18.md`; `scripts/deploy.mjs`.

Evidence:

- GitHub listed four successful checks on main after #88 at [15e3243](https://github.com/StephenSook/before-it-breaks/commit/15e3243466fe85ae984479306ed651c353091a3d). Push run [50258544424](https://github.com/StephenSook/before-it-breaks/actions/runs/50258544424) finished at 08:55 UTC on 18 December.
- The three jobs were [heavy checks 155011134611](https://github.com/StephenSook/before-it-breaks/actions/runs/50258544424/job/155011134611), [browser tests 155011134290](https://github.com/StephenSook/before-it-breaks/actions/runs/50258544424/job/155011134290) and [gate 155019780165](https://github.com/StephenSook/before-it-breaks/actions/runs/50258544424/job/155019780165).
- The [Socket report 155011146773](https://github.com/StephenSook/before-it-breaks/runs/155011146773) passed on 15e3243.
- docs/runs/2026-12-18.md:44 records production v3.9.0 at ae278fd-20261218-052131-30d8 from #85.
- All four checks on ae278fd5a4cf7a8453424078521cf13ef362a6e0 passed. Push run [50229121319](https://github.com/StephenSook/before-it-breaks/actions/runs/50229121319) finished at 05:19 UTC.
- GitHub also listed four successful checks each for #83 (3b4e700, [50195879490](https://github.com/StephenSook/before-it-breaks/actions/runs/50195879490)), #84 (3a58f11, [50205755255](https://github.com/StephenSook/before-it-breaks/actions/runs/50205755255)) and #87 (2dd363a, [50238354089](https://github.com/StephenSook/before-it-breaks/actions/runs/50238354089)).
- .github/workflows/checks.yml:178-190 makes the gate fail unless both jobs succeed.
- scripts/gate.test.mjs:159-183, :495 and :513 cover missing or skipped tests, a failed browser test and a partial run.
- scripts/deploy.test.mjs:172 and :201 check for a changed commit and the exact build tag.
- scripts/deploy.mjs:201-240 checks the local commit and build files. It does not read GitHub's check runs.

Still missing:

- Show that deployment stops if checks are missing, failed or for another commit. The latest production record covers #85, before #87 and #88.
- An independent review of the whole tree before the freeze.

## G-22

**NOT YET.** A large check finishes within a measured time: five rounds on the large board under 20 seconds each, each step under Forge's time limits, with progress, bounded retries and a final state for every job, also when jobs overlap, quota runs out or a step times out.

How it is checked: `docs/runs/2026-12-14.json`; `app/test/budget.test.ts`; `app/test/limits.test.ts`; `app/test/used-up.test.ts`; `app/test/after-end.test.ts`; `app/test/door.test.ts`; `ui/test/flow.test.ts`; `app/test/practice.test.ts`; `ui/test/screens.test.tsx`.

Evidence:

- docs/runs/2026-12-14.json records 12.3, 15.1, 11.8, 11.8 and 12.2 seconds on 4,641 items. No Jira request failed.
- app/test/budget.test.ts:13 and :22 estimate the cost and flag slow loops. app/test/limits.test.ts:31 returns a booking after a failed start.
- app/test/door.test.ts:35-50 allows one bounded retry. app/test/used-up.test.ts:168 ends a check at the quota with NOT PROVEN.
- app/test/after-end.test.ts:48 and :79 cover a dead worker's lock and the next read.
- ui/test/flow.test.ts:226 and :747 cover timeout, overlapping checks, cancellation and restart.
- app/test/practice.test.ts:155, :365 and :378 bound the step, board search and wait. ui/test/screens.test.tsx:1039 shows which count is late.

Still missing:

- Measure peak memory per round and time the longest full step against the Forge limit on the installed app.

## G-23

**NOT YET.** Retries make exactly one change: two presses, a lost reply, a crash between steps or an uncertain answer never make a second item or pull request, and Jira is read back to settle what happened.

How it is checked: `app/test/deliver-work.test.ts`; `app/test/deliver-close.test.ts`; `app/test/pull.test.ts`; `app/test/practice.test.ts`; `ui/test/flow.test.ts`.

Evidence:

- app/test/deliver-work.test.ts:168, :212, :259 and :337 cover a crash, uncertain replies and a lost save without another create.
- app/test/deliver-close.test.ts:148 and :173 serialize two presses and read Jira after a lost reply.
- app/test/pull.test.ts:188 and :203 recover by branch. Line 292 allows only one request after two presses. Line 551 checks for an existing comment before retrying.
- app/test/practice.test.ts:608, :623, :682 and :689 recover a partial batch and prevent two windows making a second batch.
- ui/test/flow.test.ts:380 and :402 retry a failed step once and keep the batch.

Still missing:

- Interrupt a real Jira write and confirm by read-back that only one change was made.

## G-24

**NOT YET.** The daily read runs with no person present, reports each change once, survives a failed fetch, a replay and a late older event, and its metric and alert are seen to fire and recover.

How it is checked: `app/src/watch/daily.test.ts`; `app/src/watch/index.test.ts`; Forge console metrics and alert; `app/manifest.yml`; `app/src/proof/metrics.ts`; `app/test/metrics-live.test.ts`; `packages/catalogue/test/quiet.test.ts`.

Evidence:

- app/manifest.yml:28-31 schedules the watch daily.
- app/src/watch/daily.test.ts:31 checks a repeat and a late event. Lines 78 and 140 separate manual reads and bound the run.
- app/src/watch/index.test.ts:31 saves one change despite a failed fetch. Line 92 resumes the day after an interruption.
- packages/catalogue/test/quiet.test.ts:4 warns once per change.
- app/src/proof/metrics.ts:5 lists five proof counters. app/test/metrics-live.test.ts:11-21 uses a stand-in for Forge to check their names.
- CANNOT VERIFY the reported Forge console setup. The earlier page lists five counters and an alert, but there is no console record to inspect.

Still missing:

- Observe an unattended scheduled run in the Forge log.
- Observe the watch metric, the alert firing and its recovery.

## G-25

**NOT YET.** Dates hold at the edges: one second before, at and after 30 January 2027 00:00 UTC, in other time zones and across month and year ends, with a moved or withdrawn date, and seen, scheduled, expired and removed times kept apart.

How it is checked: `ui/test/date.test.tsx`; `crates/bib-core/tests/own_rows.rs`; `app/test/call-only.test.ts`; `app/src/watch/sources.test.ts`; `web/e2e/home.spec.ts`; `docs/runs/2026-12-18.md`; `ui/test/screens.test.tsx`.

Evidence:

- ui/test/screens.test.tsx:637-647 checks the second before, at and after midnight UTC on 30 January 2027.
- ui/test/date.test.tsx:23-51 checks the second before and the start of 30 January 2027 UTC in three zones. Los Angeles also covers the next second.
- ui/test/date.test.tsx:53-76 separates an early switch-off from the date and crosses the year boundary. The date table extends into February.
- crates/bib-core/tests/own_rows.rs:785 compares timestamps a second apart. app/test/call-only.test.ts:89 uses 00:00:01 UTC.
- app/src/watch/sources.test.ts:96 covers moved and withdrawn dates.
- web/e2e/home.spec.ts:27 checks the public observation time and 410. docs/runs/2026-12-18.md:62 records a login reply on 18 December.

Still missing:

- One test that keeps the observation, scheduled date, expiry and actual removal times separate.

## G-26

**NOT YET.** Each person sees and changes only what Jira lets them: reads run as the person, a check sends only GET requests plus two read-only POSTs, and a denied or removed person gets a plain refusal in the page, in Rovo and through MCP.

How it is checked: `tests/faults/repairs.test.ts`; `scripts/live-facts/live-facts.test.mjs`; `app/test/door.test.ts`; `app/test/app.test.ts`; `packages/sandbox/test/asking.test.ts`; `app/test/mcp.test.ts`; `app/src/resolvers/live.ts`; `app/src/jira/ask.ts`.

Evidence:

- app/src/resolvers/live.ts:37 uses app/src/jira/ask.ts:12 to read as the signed-in person.
- packages/sandbox/test/asking.test.ts:8, :91 and :106 cover GET, blocked writes and the two search and count POSTs. scripts/live-facts/live-facts.test.mjs:6 checks the same limit.
- tests/faults/repairs.test.ts:58 and :68 reject proof under another identity and catch lost access.
- app/test/door.test.ts:207 and :216 distinguish missing user consent from a missing app permission.
- app/test/app.test.ts:219 and :272 check the requested permissions. app/test/mcp.test.ts:131 hides a proof from another account or site.

Still missing:

- Run as a regular member on real Jira, then remove board access. Check the refusal on the page, in Rovo and through MCP.

Changed on 15 December: two read-only POST requests are allowed, because Jira's new search and count calls use POST and change nothing.

## G-27

**NOT YET.** Code a person loads stays inside the app's boundary: folder files go to Atlassian's storage for the run and are deleted after; logs, work items, receipts and tool answers hold no file text.

How it is checked: `app/test/check.test.ts`; `app/test/practice.test.ts`; `app/test/deliver-work.test.ts`; `docs/permissions.md`; `app/test/next-breaks.test.ts`; `app/test/deliver-document.test.ts`.

Evidence:

- docs/permissions.md:22 gives the storage limits. Files are usable for 24 hours and due for deletion within three days.
- app/test/next-breaks.test.ts:47-108 first finds a marker in the temporary scan. It stays out of logs, Jira, receipts, tool answers and the records left after expiry.
- app/test/check.test.ts:296, app/test/practice.test.ts:1064 and app/test/deliver-work.test.ts:15 check logs for private text.
- app/test/deliver-document.test.ts:46 keeps repository text inert in document nodes.

Still missing:

- Observe deletion on the installed app within the stated time.

Changed on 15 December: code from a folder is read in Atlassian's cloud for the run and deleted afterwards, instead of never leaving the maker's computer.

## G-28

**NOT YET.** A person approves every write: the exact preview, revision, destination and action. An agent cannot approve. A stale, changed, repeated or cancelled proposal writes nothing, and closing needs its own press.

How it is checked: `tests/faults/repairs.test.ts`; `app/test/deliver-work.test.ts`; `app/test/pull.test.ts`; `app/test/deliver-close.test.ts`; `app/test/mcp.test.ts`; `ui/test/screens.test.tsx`.

Evidence:

- app/test/deliver-work.test.ts:15, :120 and :144 check the exact destination and preview, reject changed or cancelled approvals and recompute the repair.
- tests/faults/repairs.test.ts:144 shows no writes from two expired attempts and one write after fresh approval.
- app/test/pull.test.ts:116, :137 and :292 check the revision, approved bytes and owner. Two presses produce one request.
- app/test/pull.test.ts:844 and app/test/mcp.test.ts:154 leave approval to the owner on the page.
- ui/test/screens.test.tsx:1355 checks Cancel. app/test/deliver-close.test.ts:15 requires a separate Close press.

Still missing:

- Edit a proposal before approval and show that only the new preview can be approved.
- Observe the same refusals through Rovo and MCP on the installed app.

## G-29

**NOT YET.** Two people can add and remove the practice items safely: only untouched items the app made are removed, touched ones are named and kept, nobody is notified, and practice runs stay out of counts of real use.

How it is checked: `app/test/practice.test.ts`; `app/test/metrics.test.ts`; `docs/numbers/practice.json`; `docs/runs/2026-12-18.md`; `ui/test/screens.test.tsx`; `ui/src/flow.ts`; `app/src/proof/check.ts`.

Evidence:

- app/test/practice.test.ts:272 checks labels and no assignee. Lines 735 and 743 remove untouched items and name the changed items kept.
- app/test/practice.test.ts:831 keeps two people's batches separate in a test. Lines 682 and 689 cover simultaneous presses.
- docs/numbers/practice.json:2-12 and :51-54 record 60 items made and removed on 15 December.
- docs/runs/2026-12-18.md:8-14 and :44-49 record one-press removal on both free sites.
- app/test/practice.test.ts:285 and :378 cover the filtered board fix in #85. ui/test/screens.test.tsx:226 and :260 cover later removal and retry limits in #87.
- ui/src/flow.ts:1528 starts the normal sample path after setup. app/src/proof/check.ts:232 and :753 count live checks without a separate practice flag.
- app/test/metrics.test.ts:55-74 excludes simulated and deliberately broken runs. The owner's finished-check counter includes live sample checks.

Still missing:

- Preview cleanup by run id and repeat with two people on the installed app. Check that nobody gets a notification.
- Show that any count of real use excludes practice runs.

## G-30

**NOT YET.** The repository stays fit to be public: the secret scan over all history, the private-word scan before each push and a licence check of what we ship all pass, on every push.

How it is checked: node scripts/gate.mjs (secrets, private-words, banned-characters); push hook on this PC; `LICENSE`; `scripts/lib/pre-push.mjs`; `scripts/gate.test.mjs`.

Evidence:

- Run 50258544424 scanned 997 commits for secrets and 609 files for banned characters. The dependency audit covered 651 packages and allowed 15 known advisories.
- The hosted job did not run private-words. On Windows, private-words passed on 613 files and banned-characters passed on 610 files during this review.
- The local push hook runs scripts/lib/pre-push.mjs:12-40. It checks the outgoing commit and runs the private-word scan.
- scripts/gate.test.mjs:212, :268, :408 and :562 cover a planted key, private text, missing lists and a blocked push from another worktree.
- LICENSE:2-3 gives this project the Apache License, version 2.0.

Still missing:

- Check the licences of shipped dependencies on each push.
- Confirm the private-word scan on every push. The local hook covers only pushes made with that hook installed.

Changed on 15 December: the repository is public, so these scans run on every push instead of once before release.

## G-31

**NOT YET.** Someone new to the app finds the affected line, reads the diff, rejects or approves without retyping, and can tell advice, blocked writes and finished actions apart, on the installed page at a laptop size.

How it is checked: `ui/e2e/journey.spec.ts`; a person new to the app; `ui/e2e/pull-request.spec.ts`; `ui/e2e/repositories.spec.ts`; `docs/runs/2026-12-18.md`; `ui/test/screens.test.tsx`.

Evidence:

- ui/e2e/journey.spec.ts:23 and :37-81 take the keyboard route through the sample and a repository, patch download, approval and saved item.
- ui/test/screens.test.tsx:823, :1355 and :1599 show the diff, cancellation and a proposal awaiting approval.
- ui/e2e/pull-request.spec.ts:16 and ui/e2e/repositories.spec.ts:4 follow a submitted fix and an owner's repository list.
- docs/runs/2026-12-18.md:12-13 records the work item and panel on the installed app. It does not identify a first-time user.

Still missing:

- Watch a new user find the line, read the diff and decide without retyping on the installed page at laptop size.
- Check that they can tell advice, blocked writes and completed actions apart.

## G-32

**NOT YET.** Every view says whether a result is live, recorded, stale, zero, capped or failed, with its date, revision and how much was checked, in the page, the chat, the tool output and the work item.

How it is checked: `app/test/mcp.test.ts`; `app/test/deliver-panel.test.ts`; `web/e2e/proof.spec.ts`; `ui/test/labels.test.tsx`; `ui/test/repositories.test.tsx`; `web/e2e/receipt.spec.ts`; `docs/runs/2026-12-18.md`; `app/test/deliver-work.test.ts`; `app/test/receipt-card.test.ts`.

Evidence:

- ui/test/labels.test.tsx:17 and :60 check labels for recorded, simulated, call-only and deliberately broken checks, plus dates for earlier results.
- app/test/mcp.test.ts:261 labels simulated runs. app/test/deliver-panel.test.ts:70 and :169 show dated results and exclude unrelated proofs.
- app/test/deliver-work.test.ts:476 keeps simulated checks out of work items. app/test/receipt-card.test.ts:17 requires a valid signature before naming the revision.
- web/e2e/proof.spec.ts:31 and :211 show the recorded proof and hide unconfirmed numbers. web/e2e/receipt.spec.ts:304 separates zero from a missing count.
- ui/test/repositories.test.tsx:97 and :148 keep partial reads out of the clean count. docs/runs/2026-12-18.md:32 records the checked pull request and revision.

Still missing:

- Compare live, recorded, stale, zero, capped and failed results across the page, chat, tool and work item. Check date, revision and coverage in each.

## G-33

**NOT YET.** Every state works with a keyboard, at a narrow width and at 200 percent zoom, with focus returned, readable contrast and a text cue beside every colour.

How it is checked: `ui/e2e/journey.spec.ts`; `ui/e2e/interaction.spec.ts`; `ui/e2e/colour.spec.ts`; `web/e2e/receipt.spec.ts`.

Evidence:

- ui/e2e/journey.spec.ts:23, :37, :83 and :194 cover keyboard use, announcement order and focus return.
- ui/e2e/journey.spec.ts:241 doubles the text size on one result. ui/e2e/interaction.spec.ts:17 checks scrolling in short frames.
- ui/e2e/colour.spec.ts:111 checks contrast on the proof board and catches deliberately faint text.
- web/e2e/receipt.spec.ts:257 and :326 check a cross beside a wrong count and outcomes at phone and desktop widths.

Still missing:

- Check every installed state at 200 percent browser zoom and narrow widths with the keyboard. Verify focus, contrast and text cues for colour.
- Listen to the announcements with a screen reader.

## G-34

**NOT YET.** After any failure the person learns what failed, who owns it, what was kept and the next step, and a retry redoes only the unfinished part.

How it is checked: `ui/test/flow.test.ts`; `app/src/resolvers/filters.test.ts`; `app/test/deliver-work.test.ts`; `app/test/pull.test.ts`; `ui/test/repositories.test.tsx`; `docs/runs/2026-12-18.md`; `app/test/check.test.ts`; `app/test/practice.test.ts`.

Evidence:

- ui/test/flow.test.ts:196, :226 and :502 cover the next step, timeout and repository error. Lines 380 and 402 retry a failed practice step and keep the batch.
- app/src/resolvers/filters.test.ts:114 and :152 keep earlier results or explain a failed first page. app/test/check.test.ts:129 resumes at the next read.
- app/test/deliver-work.test.ts:154 and :192 distinguish uncertain writes from refusals. app/test/pull.test.ts:551 checks for the comment before trying again.
- ui/test/repositories.test.tsx:224 continues after download timeouts. app/test/practice.test.ts:1087 names a site migration.
- docs/runs/2026-12-18.md:51-58 records the stuck wait. app/test/practice.test.ts:378 checks the stop reason and removal when all boards filter the batch.

Still missing:

- Force a denied read, timeout, partial page, failed comment and lost save on the installed app.
- For each, check the cause, owner, retained work, next step and retry of only unfinished work.
