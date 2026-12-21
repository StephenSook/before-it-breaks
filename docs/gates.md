# What each check covers

## 20 December 2026

- **9 proven end to end.** Paging, verdicts, fresh approval, one change per retry, receipt integrity, a live run traced to Jira, date checks, the release checks on the deployed commit and the scan's account of every call passed.
- **0 checks with known misses.** The scan lists every sampled held-out request that the finder did not report, at its line, for a check by hand.
- **20 open.** They need installed runs, people to try the app, more data, a scheduled run or build and review checks.

The [20 December MCP run](runs/2026-12-20-mcp.md) records the MCP tools on the installed app. The [19 December run](runs/2026-12-19.md) records the rollback, proof, deploy checks and watch reading.
The evidence commit was `7af88c4`. Forge labelled that production build `4.3.0`. Main was at `7af88c4`.
The [release details](gates.json) give the full main commit and production build tag.
[Push run 50682269886](https://github.com/StephenSook/before-it-breaks/actions/runs/50682269886) covered `7af88c4` on 20 December.

A check passes only when every part has evidence and nothing is missing.
FAIL means the evidence shows a miss. NOT YET means evidence is still missing.
CANNOT VERIFY means we could not inspect the claimed evidence.
Some check numbers are absent because they cover our own process.

**Counts** PASS 9, FAIL 0, NOT YET 20, CANNOT VERIFY 0.

**Parts in / open** counts evidence entries and missing items for each check. Select a check to read both lists.

| Check | What it asks | Status | Parts in / open | What the open part needs |
|---|---|---|---|---|
| [G-04](#g-04) | Paging preserves the answer | PASS | 12 / 0 | None |
| [G-05](#g-05) | The verdict follows the evidence | PASS | 12 / 0 | None |
| [G-06](#g-06) | Changed inputs need a fresh check | PASS | 5 / 0 | None |
| [G-07](#g-07) | Anyone can check receipt integrity offline | PASS | 13 / 0 | None |
| [G-20](#g-20) | Trace a live result to Jira | PASS | 8 / 0 | None |
| [G-25](#g-25) | Dates and expiry stay separate | PASS | 7 / 0 | None |
| [G-02](#g-02) | The finder accounts for every call | PASS | 11 / 0 | None |
| **Installed Jira** | | | | |
| [G-10](#g-10) | Reopen and close approved work | NOT YET | 5 / 2 | Close a real item and read back its status. Keep unrelated, dismissed and unshipped work open. |
| [G-13](#g-13) | Explain an empty or blocked site | NOT YET | 9 / 2 | See the reason, retry and signed example when live checks fail. |
| [G-16](#g-16) | Jira, Rovo and MCP agree | NOT YET | 7 / 2 | Compare fresh chats with Jira. Check who decides SAME. Try Jira without Rovo or credits. |
| [G-19](#g-19) | The manifest matches the install | NOT YET | 9 / 1 | Use every module, handler, scope, schedule and tool. |
| [G-22](#g-22) | A large check finishes on time | NOT YET | 7 / 1 | Measure peak memory and compare the longest step with the Forge limit. |
| [G-23](#g-23) | Retries make one change | PASS | 7 / 0 | None |
| [G-27](#g-27) | Uploaded code stays private | NOT YET | 6 / 1 | Observe file deletion within the stated time. |
| [G-28](#g-28) | A person approves each write | NOT YET | 7 / 2 | Change a preview. Check refusals through Rovo and MCP. |
| [G-32](#g-32) | Each view explains its result | NOT YET | 5 / 1 | Compare dates, revisions and coverage for all states across views. |
| [G-34](#g-34) | Recovery keeps completed work | NOT YET | 5 / 2 | Force read and write failures. Check the explanation and retry only unfinished work. |
| **People and access** | | | | |
| [G-26](#g-26) | Jira permissions apply everywhere | NOT YET | 5 / 1 | Remove a member's board access. Check Jira, Rovo and MCP. |
| [G-29](#g-29) | Practice items are safe to remove | NOT YET | 8 / 2 | Use two people. Check cleanup by run, notifications and counts of real use. |
| [G-31](#g-31) | A new user can decide | NOT YET | 4 / 2 | Watch a new user find the change and tell advice from completed work on a laptop. |
| [G-33](#g-33) | Every view is accessible | NOT YET | 5 / 2 | Test keyboard, narrow layout, zoom, contrast, focus and screen reader output. |
| **More apps, data and sources** | | | | |
| [G-01](#g-01) | A real repair applies and matches | NOT YET | 6 / 1 | Test both versions and compare a second app on Jira. |
| [G-03](#g-03) | Each retirement has a source | NOT YET | 7 / 2 | Trace dates and replacements. Check the other headers and a failed read. |
| [G-08](#g-08) | Measure the finder and repairs | NOT YET | 7 / 2 | Use fresh files, an independent reader and live Jira comparisons. |
| [G-14](#g-14) | The answer follows the inputs | NOT YET | 6 / 2 | Repeat on three more boards and another site's repository. |
| **Scheduled runs and alerts** | | | | |
| [G-24](#g-24) | The daily read works unattended | NOT YET | 8 / 1 | Observe the metric, alert and recovery. |
| **Build and review** | | | | |
| [G-18](#g-18) | A clean build runs every suite | NOT YET | 8 / 2 | Build on Windows. Run omitted checks, compare outputs and remove an input. |
| [G-21](#g-21) | Only a checked commit can ship | PASS | 13 / 0 | None |
| [G-30](#g-30) | Each push is safe to publish | NOT YET | 6 / 1 | Check dependency licences and private words on every push. |

## G-01

**NOT YET.** The repair the product writes, applied to real app code, gives the same answer as the original code on a real Jira, and the patch applies cleanly to the untouched original.

**Sources** `scripts/save-runs.mjs`, `docs/runs/2026-12-14.json`, `app/test/deliver-patch.test.ts`, `app/test/patch.test.ts`, `app/test/check-pull.test.ts`, `docs/runs/2026-12-18.md`.

**Evidence**

- docs/runs/2026-12-14.json records five matches on the 4,641-item backlog. The address change alone differed every time.
- app/test/deliver-patch.test.ts:15 applies the patches to a clean clone and compares every file byte for byte.
- app/test/patch.test.ts:8 checks clean copies. Line 20 applies the engine's patch to the sample app.
- docs/runs/2026-12-18.md:8 and :46 record SAME ANSWER on free sites with 60 and 63 items. The correction cites the signed receipt.
- app/test/check-pull.test.ts:79 checks the submitted code without generating a repair. The live pull requests test existing fixes.
- On 21 December the same patch was applied to a fresh clone of the sample app at 8aaf27e: git apply --check passed and the patch changed src/backlog.js (6 lines added, 2 removed). The sample app has no tests or type checks of its own. node --check passed on every src file before and after. A type check with tsc --allowJs --checkJs gave 8 errors before the patch and the same 8 after it.

**Still missing**

- The same patch and live comparison on a second app's code, kept private.

On 15 December we limited the public record to our sample app. The run on another app's code stays private.

## G-02

**PASS.** The scan accounts for every file and every call: files read, files skipped with the reason, and calls it could not resolve, listed at their lines. A scan never reports clean while something went unread.

**Sources** `crates/bib-scan/tests/finder.rs`, `crates/bib-scan/tests/reading.rs`, `crates/bib-scan/tests/file_accounting.rs`, `scripts/file-accounting.mjs`, `scripts/file-accounting.test.mjs`, `crates/bib-scan/tests/clients.rs`, `scripts/study.mjs`, `eval/README.md`, `crates/bib-scan/tests/golden_repairs.rs`, `docs/numbers/study.json`, `crates/bib-scan/src/untraced.rs`, `tests/faults/finder-parity.test.ts`

**Evidence**

- crates/bib-scan/tests/finder.rs:44 counts files and calls. Line 130 lists each unresolved call once at its line.
- crates/bib-scan/tests/reading.rs:67 gives the reason for each skipped read.
- crates/bib-scan/tests/file_accounting.rs compares a separate directory walk with the paths the scanner read, skipped, failed or cut short. It checks the reason for each unread file and rejects duplicate or missing paths. scripts/file-accounting.test.mjs checks the same four groups with the built engine.
- crates/bib-scan/tests/clients.rs:400, :427 and :454 cover one local helper and branches.
- Pull request #88 covers a variable sprint id in crates/bib-scan/tests/finder.rs:11. crates/bib-scan/tests/golden_repairs.rs:32 checks the reasons for refusing two page loops.
- eval/README.md:25-36 reports 136 calls and 350 warnings on 279 held-out files at cd8e3fd. All 40 sampled calls were real.
- eval/README.md:33-36 reports real requests on 11 of 40 sampled unreported lines. Six were in files with no findings.
- README.md under What it does not do warns that a helper passing an address to another function can hide a call.
- [#136](https://github.com/StephenSook/before-it-breaks/pull/136) adds a text check. crates/bib-scan/src/untraced.rs lists each retiring address in a string or template that the finder cannot trace to a request, at its file and line, for a check by hand. tests/faults/finder-parity.test.ts runs the finder fixtures from main (1,058 scans at ded2eec) and requires the same results apart from the new rows.
- [#140](https://github.com/StephenSook/before-it-breaks/pull/140) lists addresses written without their leading slash. eval/README.md:49-65 scores two frozen draws with the engine at f415cfa: 23 of 23 held-out real misses are listed at their line (95% Wilson interval 85.7% to 100%), 11 of 11 in the study draw and 12 of 12 in a fresh draw labelled from the cards alone and frozen before scoring (eval/recall-fresh.sha256). 5 of 57 held-out lines that are not requests are listed too.
- Both development misses not listed are accounted for. The scan lists the file it cannot parse as skipped, with the line where the code breaks. The other line is in a file whose code is commented out.

## G-03

**NOT YET.** Every retirement date and replacement traces to its public source, with the text, the source version and when it was read. A moved, edited or withdrawn notice, an unrelated date, or a failed fetch is caught and shown.

**Sources** `app/src/watch/sources.test.ts`, `app/src/watch/index.test.ts`, `packages/catalogue/test/catalogue.test.ts`, `docs/live-facts.md`, `web/e2e/home.spec.ts`, `docs/runs/2026-12-18.md`, `ui/test/screens.test.tsx`, `web/old-call.ts`.

**Evidence**

- packages/catalogue/test/catalogue.test.ts:39 checks the date and replacement for board calls. Line 90 compares a workflow header with both published dates.
- docs/live-facts.md:171-181 lists the shutdown headers seen on five of eight old calls. The other three were not read.
- app/src/watch/sources.test.ts:43 excludes unrelated dates. Lines 57, 79 and 96 cover conflicts, edits, moves and withdrawals.
- app/src/watch/index.test.ts:31 saves a change when another source fails.
- ui/test/screens.test.tsx:1720 and :1735 show the source, changed words and dates, including conflicts.
- Pull request #84 separates a reply from a retirement date. web/old-call.ts:17-18 requires the login text with 401 and treats 410 as gone. web/e2e/home.spec.ts:27 checks the displayed line.
- docs/runs/2026-12-18.md:62 records the public 401 with the login text.

**Still missing**

- Trace every replacement and date to the exact source version, words and read time.
- Check the remaining live headers separately from the published text and show a failed fetch on the installed page.

## G-04

**PASS.** Paging keeps the original answer: every key in order at 0, 49, 50, 51, 100 and over 200 items, through a full last page and the empty page after it, while missing pages, loops, repeated items, reordering, caps and an ignored offset are caught. Without proof of the end, the answer is NOT PROVEN.

**Sources** `tests/faults/repairs.test.ts`, `tests/mock-jira/index.test.ts`, `packages/engine/test/engine.test.ts`, `docs/live-facts.md`, `tests/golden/verdicts.json`, `app/test/walk.test.ts`, `crates/bib-core/tests/golden_verdicts.rs`, `docs/runs/2026-12-18.md`.

**Evidence**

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

**PASS.** SAME needs a repeat. A dropped field, swapped id or reordered list at the same count gives DIFFERENT with the first difference. An empty, failed, partial, drifting or incomparable run gives NOT PROVEN with its reason.

**Sources** `tests/faults/repairs.test.ts`, `app/test/verdicts.test.ts`, `crates/bib-core/tests/golden_verdicts.rs`, `tests/golden/verdicts.json`, `crates/bib-core/src/verdict.rs`, `tests/oracle/test_verdict.py`, `docs/runs/2026-12-14-broken-on-purpose.json`, `app/test/check.test.ts`, `app/test/walk.test.ts`, `docs/runs/2026-12-18.md`, `tests/oracle/verdict.py`.

**Evidence**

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

**PASS.** Approval needs a fresh check after a change. This includes changes to code, patch, branch, query, site, person, permissions, data, rule or time window. The old result becomes historical.

**Sources** `app/test/deliver-work.test.ts`, `app/test/check.test.ts`, `app/test/deliver-close.test.ts`, `app/test/mcp.test.ts`, `app/test/limits.test.ts`.

**Evidence**

- app/test/deliver-close.test.ts:92-146 changes code, patch, branch, query, arguments, data, item, rule, version, site, person, permissions and time one at a time. Each blocks closing. Both receipts remain after a fresh check.
- app/test/check.test.ts:117 requires a restart after permissions change. Line 210 flags a change to the code, patch, input or person.
- app/test/deliver-work.test.ts:120 and :144 reject stale approval and recompute the repair before sending it.
- app/test/mcp.test.ts:158 checks separate decisions on two proposals. app/test/limits.test.ts:114 counts overlapping proposals once.
- app/test/mcp.test.ts:295 changes each board path in turn. The old approval fails for that entry. The other entry still works. The changed entry needs a fresh preview. The test failed before the fix in dcb354d. Pull request #95 merged the fix.

## G-07

**PASS.** Anyone can check a receipt offline without our app, with a public key pinned separately. The checker rejects changed bytes, cuts, unknown keys, a page removed from the signed item count and swapped runs. A valid old signature proves integrity only.

**Sources** `crates/bib-core/tests/receipt.rs`, `web/e2e/offline.spec.ts`, `web/e2e/proof.spec.ts`, live https://beforeitbreaks.vercel.app/r and /keys.json, `web/e2e/proof-set.spec.ts`, `scripts/key-fingerprints.test.mjs`, `docs/runs/2026-12-18.md`, `web/tests/receipt.test.ts`, `web/e2e/receipt.spec.ts`, `mobile/README.md`, `.github/workflows/receipts-ios.yml`, `.github/workflows/monitor.yml`.

**Evidence**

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
- GitHub release v3.13.0 includes bib-receipts-1.0.0.apk. README.md lists its SHA-256. The iPhone app 1.0 is in App Store review.
- .github/workflows/receipts-ios.yml read a printed receipt square from a photo in the iPhone simulator. Run 50425413095 passed.
- .github/workflows/monitor.yml checks /r daily. The original must show SAME ANSWER and the changed copy must show CHANGED AFTER SIGNING.

**Limit** A signature shows that the signed record is intact. The receipt alone cannot rebuild the comparison from the original evidence. It cannot replay the pages or prove the result still holds.

## G-08

**NOT YET.** On public code we did not write, with labels frozen by hash first, the scan and the repairs are measured against a plain text search, with denominators, misses, refusals and wrong answers printed, and retuned cases kept out of the score.

**Sources** `scripts/study.mjs`, `eval/README.md`, `eval/labels.sha256`, `docs/numbers/study.json`, `eval/holdout.sha256`, `eval/recall.sha256`, `scripts/study.test.mjs`.

**Evidence**

- docs/numbers/study.json:2-23 dates the study to 18 December at cd8e3fd. Its seal matches eval/holdout.sha256.
- scripts/study.mjs:450-465 checks the frozen labels and the draw. scripts/study.test.mjs:105, :124 and :201 reject a changed set or labels and exclude the original cards.
- The label hashes in docs/numbers/study.json:177-178 and :213-214 match eval/recall.sha256.
- eval/README.md:9-17 says the team saw earlier results while changing the finder. The 18 December score uses the same held-out files and the 16 December draw.
- eval/README.md:25-36 separates 1,114 development files from 279 held out. Plain text search found 275 held-out lines, 136 unreported. All 40 sampled calls were real. Of 40 sampled unreported lines, 11 led to requests.
- eval/README.md:37-43 shows 27 held-out repairs and 12 refusals. Of the 27, two matched, none differed, two were unproven, three were refused by the box and 20 did not run.
- eval/README.md:51-55 reports 155 repairs and 63 refusals across both sets. The one DIFFERENT result was in development on mock Jira.

**Still missing**

- Score a fresh set that excludes cases used for tuning. The published counts do not identify which cases informed changes.
- A second independent reader for the labels and a real Jira comparison for the study repairs.

## G-10

**NOT YET.** After approval you can reopen the work item and patch. Closing needs a fresh check of the shipped code and a separate press. The app reads the status back from Jira.

**Sources** `app/test/deliver-close.test.ts`, `app/test/deliver-work.test.ts`, `app/test/pull.test.ts`, `docs/runs/2026-12-18.md`.

**Evidence**

- app/test/deliver-work.test.ts:15 previews the destination, saves the key and reads the item back.
- app/test/deliver-close.test.ts:15-71 reopens the item and rejects stale proof, a draft revision and extra or skipped code. Closing takes a separate press.
- app/test/deliver-close.test.ts:173 reads Jira after a lost reply. Line 204 checks the original target and arguments.
- app/test/pull.test.ts:230 finds the open patch again. Lines 354-411 check merged files and close the sample item in a test.
- docs/runs/2026-12-18.md:11-13 records a real work item, receipt card and panel.

**Still missing**

- Reopen the item and patch later, then close and read back the shipped change on real Jira.
- Show that an unrelated merge, a dismissed item and an unshipped branch each leave the item open.

## G-13

**NOT YET.** On an empty or blocked site the app says what is true: no board, no matches, no permission, a source that cannot be read, a site under restriction, or a retired call, each with its reason and a way to try again. Sample items are made only after a press and removed by their own ids.

**Sources** `ui/test/screens.test.tsx`, `app/test/practice.test.ts`, `app/test/retired.test.ts`, `app/src/watch/index.test.ts`, `docs/runs/2026-12-18.md`, `app/test/repositories.test.ts`, `ui/test/flow.test.ts`.

**Evidence**

- ui/test/screens.test.tsx:718, :1129 and :1190 distinguish no board, missing permission and a board the person cannot open.
- app/test/repositories.test.ts:124 separates an unreadable repository from no matches. app/src/watch/index.test.ts:31 handles a failed source.
- app/test/practice.test.ts:1087 and :1095 explain restrictions. app/test/retired.test.ts:20-49 distinguishes retirement from a blocked read.
- app/test/retired.test.ts:144 keeps the earlier signed result and date after a 410 and a reload.
- ui/test/flow.test.ts:330 makes nothing before the press. app/test/practice.test.ts:735 removes the batch by id.
- docs/runs/2026-12-18.md:7-14 and :44-49 record practice setup and removal on free sites.
- docs/runs/2026-12-18.md:51-58 records the filtered board that never finished and the fix in #85.
- app/test/practice.test.ts:285, :305 and :378 cover a visible board, a replacement count and a stop with cleanup. Lines 393 and 403 cover slow counts in #87.
- On 20 December a new free Jira site with only the default Kanban space installed the app from the README link. Show me on a sample app said "YOUR BOARDS HERE HAVE NO BACKLOG. To try this here, create a Scrum space." and offered a recorded check. After a Scrum space was added, it offered to add 60 practice items.

**Still missing**

- See the reason and retry on the installed app for no board, no matches, denied access, failed source, restricted site and retired call.
- Check the dated, signed example on the installed page when a live check cannot run.

## G-14

**NOT YET.** The answer follows the inputs: another repository, board, filter, owner or version changes the query, the diff and the returned keys, checked on boards we did not set up.

**Sources** `tests/faults/repairs.test.ts`, `app/test/verdicts.test.ts`, live checks on more than one site, `app/test/repositories.test.ts`, `web/e2e/proof-set.spec.ts`, `docs/runs/2026-12-18.md`.

**Evidence**

- tests/faults/repairs.test.ts:50 and :97 reject the wrong board or query at equal totals. app/test/verdicts.test.ts:67 checks a dropped filter.
- Pull request #83 lists public repositories by latest push in app/test/repositories.test.ts:34. Line 105 checks the earliest date and commit.
- docs/runs/2026-12-18.md:39-40 records 30 repositories listed, 7 forks or archives skipped and two retiring calls in each of the two named results.
- docs/runs/2026-12-18.md:22-32 compares #4 and #5 on one 67-item board. Only the version that pages matched.
- web/e2e/proof-set.spec.ts:5-33 checks one repair on three sites with 4,641, 60 and 63 items.
- On 20 December one-atlas held six boards. Two have backlogs with items, PLAT with 4,641 and MOBL Cowboys with 67, and both are in the evidence above. MOBL Baltimore and Tally Dev have empty backlogs. MP and MSD are Kanban boards with no backlog, and Jira answers 400. No third non-empty board that we did not set up exists on our sites.

**Still missing**

- Three rounds on each of three more non-empty boards we did not set up. List empty and failed boards separately.
- Use a new repository on another site and compare the query, diff and returned keys as each input changes.

## G-16

**NOT YET.** The Jira page, the Rovo agent and the MCP tools give the same run, verdict and reason for the same question, a model never awards SAME, and Jira stays usable when Rovo is off.

**Sources** `app/test/mcp.test.ts`, `app/test/app.test.ts`, Live MCP calls and comparison with Rovo, `docs/runs/2026-12-16-mcp.md`.

**Evidence**

- app/test/app.test.ts:197 connects the Jira agent to next-breaks and get-proof.
- app/test/mcp.test.ts:123 checks the run id, account, verdict, reason and count against the page. It refuses a changed result.
- app/test/mcp.test.ts:38, :52 and :76 refuse extra fields, bad inputs and code.
- docs/runs/2026-12-16-mcp.md:5-8 records six listed tools. Five answered on d7a16ed. On edfa9cb, get-proof returned SAME ANSWER for the id from next-breaks.
- The client used MCP-Protocol-Version 2025-03-26. The gateway refused a newer header before the app received the request.
- On 20 December on the installed app, MCP run-check and the page both gave SAME ANSWER with 4,641 on the same board. Ask the agent repeated the page's four counts word for word.
- On 20 December a new free Jira site without Rovo installed the app. The page ran the sample check there twice (SAME, 60 items) and its result screen showed no link to the agent. Using up model access cannot be forced from outside, so that case is not shown.

**Still missing**

- Compare three fresh chats per path with the page for run id, verdict and reason. Confirm the model cannot award SAME.
- Use the installed Jira page with Rovo off and again with model access used up.

## G-18

**NOT YET.** A clean checkout builds every package and runs every suite with the documented runtime and lockfiles on Linux and Windows. A missing input fails without overwriting earlier output.

**Sources** `.github/workflows/checks.yml`, `gate.config.json`, `scripts/lib/checks.mjs`, `scripts/study.test.mjs`, Local Windows checks, `README.md`, `package.json`, `app/manifest.yml`.

**Evidence**

- Run 50258544424 used Ubuntu 24.04, Node 24 and npm ci on 15e3243. The heavy job passed 17 checks, including one build, 3,213 unit tests, 144 Rust tests and 385 browser tests.
- gate.config.json:6-24 sets the minimum counts. The hosted run did not run private-words or forge-lint.
- README.md lists Node 24. It matches .github/workflows/checks.yml:37 and :129 and app/manifest.yml:209. package.json:8 sets the minimum at 22.23.4.
- scripts/study.test.mjs:134-138 checks the error and exit code for missing input. It does not compare an earlier output file.
- On Windows, 649 tests in 16 files passed with one worker in scripts and tests. The selected numbers, private-words, banned-characters and commit-messages checks passed.
- On 20 December a clean Windows clone at dd930a1 ran npm ci and the heavy gate, and two builds gave the same bytes. Three checks failed: private-words and forge-lint needed the maker's computer, and forge-lint ran before the build. [#126](https://github.com/StephenSook/before-it-breaks/pull/126) makes a public copy report those two as not run here, keeps the push hook and the maker's worktrees strict, builds the Forge bundle in the build check, runs forge-lint after it, and names Gitleaks in the README. Its tests include a real push with no private list, which is blocked.
- The same clone failed one browser test on Windows only: web/e2e/proof.spec.ts:267 measured a layout shift of 0.014 to 0.062 against 0.01, in 4 of 4 runs. Hosted Linux runs pass it. The shift shows on a second load in the same tab, not on a first visit.
- On 21 December a clean Windows clone at 21894f6 ran npm ci and the heavy gate: 17 checks passed, exit 0, with the private word check and the Forge lint reported as not run here. The browser suite passed 407 tests, web/e2e/proof.spec.ts:267 included. Two builds gave the same bytes. That test had failed on Windows in earlier runs while other jobs used the machine, so it still depends on load there.

**Still missing**

- Show that missing input fails without changing existing output.
- Find why web/e2e/proof.spec.ts:267 shifts on Windows when the machine is busy.

## G-19

**NOT YET.** Forge accepts the manifest. The installed app uses every module, function, tool, schedule and permission. The Rovo tag, description and keywords are present.

**Sources** `app/manifest.yml`, `app/test/app.test.ts`, `scripts/deploy.mjs`, `scripts/lib/pre-push.mjs`, `docs/runs/2026-12-16-mcp.md`, `docs/runs/2026-12-18.md`, `app/test/mcp.test.ts`, `docs/runs/2026-12-19.md`.

**Evidence**

- app/manifest.yml:28-31 schedules the daily read. Lines 215-224 give the Rovo tag, description and keywords.
- app/test/app.test.ts:110, :181 and :197 check the built files, handlers, resources and tool lists. Lines 219, 231, 246 and 272 check permissions and limits.
- docs/runs/2026-12-18.md:12-17 records the smart link, Teamwork Graph panel and MCP listing. docs/runs/2026-12-16-mcp.md:7 names the tools that answered across two builds.
- scripts/deploy.mjs:278 runs Forge lint before upload. Hosted run 50258544424 did not run it. scripts/lib/pre-push.mjs:12 leaves it out of the push hook.
- The Forge install list on 19 December showed production on three Jira sites. They were one-atlas-tvoe, bib-cleanwalk and stephensookra. Development also ran on one-atlas-tvoe.
- docs/runs/2026-12-19.md records next-breaks reporting version 6.13.0, DEVELOPMENT and commit 6662c21. Before the fix it always reported 0.1.0. app/test/mcp.test.ts:277 checks the version and environment.

- `forge lint -e production` on main `f9609c6`, the build Forge labelled `3.17.0`, said "No issues found" and exited 0 on 19 December.
- On 20 December on the installed app (4.3.0): the Jira page, the eight MCP tools, the Rovo agent, the receipt agent (both copies listed, DESIGN-11 answered), a smart link card in a comment, the work item panel and the workflow gate (EO-14 refused, EO-16 closed) were each seen working.
- On 20 December the README install link installed the app on a new site with no other setup. Atlassian said "Installation successful".

**Still missing**

- Match every installed module, handler, permission, schedule and tool to its use. Open each panel and run each action.

## G-20

**PASS.** The installed app runs the tested code on real Jira data. One run connects the page, storage and receipt to Jira's own read-back. The app explains its refusal if a required field is missing.

**Sources** docs/live-facts.md (real answers, recorded), `docs/runs`, `app/test/metrics-live.test.ts`, `app/test/deliver-work.test.ts`, `docs/runs/2026-12-18.md`, `docs/runs/2026-12-19.md`.

**Evidence**

- docs/live-facts.md:41-49 and :197-201 record Jira counts and item comparisons. docs/runs/2026-12-14.json identifies each check by its short proof id.
- docs/runs/2026-12-18.md:8-13 records a sample check, work item, smart link and Teamwork Graph panel on d7a16ed. The signed sample shows 60 three times.
- app/test/deliver-work.test.ts:15 checks the saved key and read-back. Lines 365-389 refuse a proposal when the only available type requires a team.
- app/test/metrics-live.test.ts:11-21 checks counter names with a stand-in for Forge. It cannot trace a live request.
- docs/runs/2026-12-19.md traces proof 1b734e51-7d3a-4eef-a641-0f63b87108c0 from start to finish in Forge after rollback. The walk counted 4,641 items with no failures. The log says the control was caught. The address change alone differed twice.
- The same proof opened on /r as SAME ANSWER for the sample app on 19 December, with 4,641 three times.
- docs/runs/2026-12-19.md follows one run on production build `f9609c6`. Proof `7af4f35d` finished SAME at 10:24 UTC with 4,641 counted one by one. Its approved work item MP-6 was created at 10:26 UTC and found again by a Jira search. The item holds the signed receipt, which /r verified. The panel read the approval back from storage and logged a Teamwork Graph read-back of the same receipt at 10:27 UTC.
- On the same build, two spaces whose create screens need fields the app does not fill refused the item. The page said "This space needs different fields. Pick another space." The Forge log shows both refusals, at 10:19 and 10:20 UTC. The message does not name the field.

## G-21

**PASS.** GitHub shows every required check passed on the exact commit merged and deployed. A missing test, a wrong commit or a failed job stops the release.

**Sources** `gh api repos/StephenSook/before-it-breaks/commits/15e3243466fe85ae984479306ed651c353091a3d/check-runs`, `.github/workflows/checks.yml`, `scripts/gate.test.mjs`, `scripts/deploy.test.mjs`, `docs/runs/2026-12-18.md`, `scripts/deploy.mjs`, `docs/runs/2026-12-19.md`.

**Evidence**

- GitHub listed four successful checks on main after #88 at [15e3243](https://github.com/StephenSook/before-it-breaks/commit/15e3243466fe85ae984479306ed651c353091a3d). Push run [50258544424](https://github.com/StephenSook/before-it-breaks/actions/runs/50258544424) finished at 08:55 UTC on 18 December.
- The three jobs were [heavy checks 155011134611](https://github.com/StephenSook/before-it-breaks/actions/runs/50258544424/job/155011134611), [browser tests 155011134290](https://github.com/StephenSook/before-it-breaks/actions/runs/50258544424/job/155011134290) and [gate 155019780165](https://github.com/StephenSook/before-it-breaks/actions/runs/50258544424/job/155019780165).
- The [Socket report 155011146773](https://github.com/StephenSook/before-it-breaks/runs/155011146773) passed on 15e3243.
- docs/runs/2026-12-18.md:44 records production v3.9.0 at ae278fd-20261218-052131-30d8 from #85.
- All four checks on ae278fd5a4cf7a8453424078521cf13ef362a6e0 passed. Push run [50229121319](https://github.com/StephenSook/before-it-breaks/actions/runs/50229121319) finished at 05:19 UTC.
- GitHub also listed four successful checks each for #83 (3b4e700, [50195879490](https://github.com/StephenSook/before-it-breaks/actions/runs/50195879490)), #84 (3a58f11, [50205755255](https://github.com/StephenSook/before-it-breaks/actions/runs/50205755255)) and #87 (2dd363a, [50238354089](https://github.com/StephenSook/before-it-breaks/actions/runs/50238354089)).
- .github/workflows/checks.yml:178-190 makes the gate fail unless both jobs succeed.
- scripts/gate.test.mjs:159-183, :495 and :513 cover missing or skipped tests, a failed browser test and a partial run.
- scripts/deploy.mjs:156-191 and :252-258 read GitHub's check runs for the exact production commit. At least four must finish successfully, including gate, heavy checks and browser tests. The daily monitor and manual phone simulator run do not count.
- scripts/deploy.test.mjs:145-195 checks that deployment stops for missing, failed, unfinished or mismatched checks and read errors. Lines 254 and 283 test a changed commit and the uploaded tag.
- docs/runs/2026-12-19.md records the first production use. Four checks passed for 6662c21. All seven production commits on 18 December passed four of four checks before their builds.
- An independent review of the whole tree at a8d424b on 20 December reported 13 problems, each with a reproduction. 11 were fixed in [#124](https://github.com/StephenSook/before-it-breaks/pull/124), each with a test that failed first. One was by design. One, a rare wrong address-only column, waits on branch task/review-verdict.
- GitHub listed four successful checks on main at [7af88c4](https://github.com/StephenSook/before-it-breaks/commit/7af88c4) after #124: gate, heavy checks, browser tests and the Socket report. Production build 7af88c4-20261220-214650-86e8 (4.3.0) and the public pages were deployed from that commit.

## G-22

**NOT YET.** A large check finishes within a measured time: five rounds on the large board under 20 seconds each, each step under Forge's time limits, with progress, bounded retries and a final state for every job, also when jobs overlap, quota runs out or a step times out.

**Sources** `docs/runs/2026-12-14.json`, `app/test/budget.test.ts`, `app/test/limits.test.ts`, `app/test/used-up.test.ts`, `app/test/after-end.test.ts`, `app/test/door.test.ts`, `ui/test/flow.test.ts`, `app/test/practice.test.ts`, `ui/test/screens.test.tsx`.

**Evidence**

- docs/runs/2026-12-14.json records 12.3, 15.1, 11.8, 11.8 and 12.2 seconds on 4,641 items. No Jira request failed.
- app/test/budget.test.ts:13 and :22 estimate the cost and flag slow loops. app/test/limits.test.ts:31 returns a booking after a failed start.
- app/test/door.test.ts:35-50 allows one bounded retry. app/test/used-up.test.ts:168 ends a check at the quota with NOT PROVEN.
- app/test/after-end.test.ts:48 and :79 cover a dead worker's lock and the next read.
- ui/test/flow.test.ts:226 and :747 cover timeout, overlapping checks, cancellation and restart.
- app/test/practice.test.ts:155, :365 and :378 bound the step, board search and wait. ui/test/screens.test.tsx:1039 shows which count is late.
- On 21 December the production logs for the past day gave these step times. The longest page step was the practice items at 4,443 ms, against the 25 second limit for a page invocation. The run-check action took at most 14,422 ms (median 13,982 ms, 4 runs), against the 55 second limit for action modules. The scan took at most 1,619 ms. Each read of a version took at most 1,206 ms.

**Still missing**

- Measure peak memory per round on the installed app. The Forge logs do not report it.

## G-23

**PASS.** Retries make exactly one change: two presses, a lost reply, a crash between steps or an uncertain answer never make a second item or pull request, and Jira is read back to settle what happened.

**Sources** `app/test/deliver-work.test.ts`, `app/test/deliver-close.test.ts`, `app/test/pull.test.ts`, `app/test/practice.test.ts`, `ui/test/flow.test.ts`.

**Evidence**

- app/test/deliver-work.test.ts:168, :212, :259 and :337 cover a crash, uncertain replies and a lost save without another create.
- app/test/deliver-close.test.ts:148 and :173 serialize two presses and read Jira after a lost reply.
- app/test/pull.test.ts:188 and :203 recover by branch. Line 292 allows only one request after two presses. Line 551 checks for an existing comment before retrying.
- app/test/practice.test.ts:608, :623, :682 and :689 recover a partial batch and prevent two windows making a second batch.
- ui/test/flow.test.ts:380 and :402 retry a failed step once and keep the batch.
- On 20 December on the new site, the page was reloaded at "MADE 30 OF 60". The next press ran the check on 60 items. Jira held 60 items with 60 different titles under one run label.
- Three fast presses of Add 60 practice items made one run: 60 items under one run label.

## G-24

**NOT YET.** The daily read runs unattended and reports each change once. It handles a failed fetch, a replay and a late older event. The metric and alert show the failure and recovery.

**Sources** `app/src/watch/daily.test.ts`, `app/src/watch/index.test.ts`, Forge console metrics and alert, `app/manifest.yml`, `app/src/proof/metrics.ts`, `app/test/metrics-live.test.ts`, `packages/catalogue/test/quiet.test.ts`, `docs/runs/2026-12-19.md`.

**Evidence**

- app/manifest.yml:28-31 schedules the watch daily.
- app/src/watch/daily.test.ts:31 checks a repeat and a late event. Lines 78 and 140 separate manual reads and bound the run.
- app/src/watch/index.test.ts:31 saves one change despite a failed fetch. Line 92 resumes the day after an interruption.
- packages/catalogue/test/quiet.test.ts:4 warns once per change.
- app/src/proof/metrics.ts:5 lists five proof counters. app/test/metrics-live.test.ts:11-21 uses a stand-in for Forge to check their names.
- CANNOT VERIFY the reported Forge console setup. The earlier page lists five counters and an alert, but there is no console record to inspect.
- docs/runs/2026-12-19.md records the production watch page at 03:05 UTC. All eight lists showed a read on 18 December at 08:54 UTC. It found CHANGE-3711. The Jira audit records API moves to a compatibility layer on 31 May 2027. The page does not establish who started the read.

- On 19 December at about 10:00 UTC the production watch page showed all eight lists last read on 19 December 2026 at 08:54 UTC, 24 hours after the read before it. Nobody opened a read, and the first deploy that day was at 09:36 UTC. The scheduled handler logs only when it fails, and the Forge log held no warning from it in three days.

**Still missing**

- Observe the watch metric, the alert firing and its recovery.

## G-25

**PASS.** Dates hold one second before, at and after 30 January 2027 00:00 UTC across time zones and month and year ends. Tests cover moved and withdrawn dates. Observation, planned retirement, expiry and removal stay separate.

**Sources** `ui/test/date.test.tsx`, `crates/bib-core/tests/own_rows.rs`, `app/test/call-only.test.ts`, `app/src/watch/sources.test.ts`, `web/e2e/home.spec.ts`, `docs/runs/2026-12-18.md`, `ui/test/screens.test.tsx`, `app/test/retired.test.ts`.

**Evidence**

- ui/test/screens.test.tsx:637-647 checks the second before, at and after midnight UTC on 30 January 2027.
- ui/test/date.test.tsx:23-51 checks the second before and the start of 30 January 2027 UTC in three zones. Los Angeles also covers the next second.
- ui/test/date.test.tsx:53-76 separates an early switch-off from the date and crosses the year boundary. The date table extends into February.
- crates/bib-core/tests/own_rows.rs:785 compares timestamps a second apart. app/test/call-only.test.ts:89 uses 00:00:01 UTC.
- app/src/watch/sources.test.ts:96 covers moved and withdrawn dates.
- web/e2e/home.spec.ts:27 checks the public observation time and 410. docs/runs/2026-12-18.md:62 records a login reply on 18 December.
- app/test/retired.test.ts:246 separates the observation, planned date, check expiry and first 410. At exactly 30 minutes the answer expires and the check cannot continue. The test failed before the fix in c4e8b77. Pull request #95 merged the fix.

## G-26

**NOT YET.** Each person sees and changes only what Jira lets them: reads run as the person, a check sends only GET requests plus two read-only POSTs, and a denied or removed person gets a plain refusal in the page, in Rovo and through MCP.

**Sources** `tests/faults/repairs.test.ts`, `scripts/live-facts/live-facts.test.mjs`, `app/test/door.test.ts`, `app/test/app.test.ts`, `packages/sandbox/test/asking.test.ts`, `app/test/mcp.test.ts`, `app/src/resolvers/live.ts`, `app/src/jira/ask.ts`.

**Evidence**

- app/src/resolvers/live.ts:37 uses app/src/jira/ask.ts:12 to read as the signed-in person.
- packages/sandbox/test/asking.test.ts:8, :91 and :106 cover GET, blocked writes and the two search and count POSTs. scripts/live-facts/live-facts.test.mjs:6 checks the same limit.
- tests/faults/repairs.test.ts:58 and :68 reject proof under another identity and catch lost access.
- app/test/door.test.ts:207 and :216 distinguish missing user consent from a missing app permission.
- app/test/app.test.ts:219 and :272 check the requested permissions. app/test/mcp.test.ts:131 hides a proof from another account or site.

**Still missing**

- Run as a regular member on real Jira, then remove board access. Check the refusal on the page, in Rovo and through MCP.

Changed on 15 December: two read-only POST requests are allowed, because Jira's new search and count calls use POST and change nothing.

## G-27

**NOT YET.** Code stays inside the app's boundary. Folder files go to Atlassian's storage for the run and are deleted afterwards. Logs, work items, receipts and tool answers hold no file text.

**Sources** `app/test/check.test.ts`, `app/test/practice.test.ts`, `app/test/deliver-work.test.ts`, `docs/permissions.md`, `app/test/next-breaks.test.ts`, `app/test/deliver-document.test.ts`.

**Evidence**

- docs/permissions.md:22 gives the storage limits. Files are usable for 24 hours and due for deletion within three days.
- app/test/next-breaks.test.ts:47-108 first finds a marker in the temporary scan. It stays out of logs, Jira, receipts, tool answers and the records left after expiry.
- app/test/check.test.ts:296, app/test/practice.test.ts:1064 and app/test/deliver-work.test.ts:15 check logs for private text.
- app/test/deliver-document.test.ts:46 keeps repository text inert in document nodes.
- On 20 December at 20:23 UTC a folder of 9 files went through Pick a folder on the installed app and was read. The three-day deletion falls after the deadline.
- On 21 December, 24 hours after that upload, the installed app showed no key and no list of past uploads, and its agent's last-scan answer named a later scan. The upload is kept for 24 hours and refused after that, and Atlassian removes the expired copy within 3 days.

**Still missing**

- Observe deletion on the installed app within the stated time.

Changed on 15 December: code from a folder is read in Atlassian's cloud for the run and deleted afterwards, instead of never leaving the maker's computer.

## G-28

**NOT YET.** A person approves every write: the exact preview, revision, destination and action. An agent cannot approve. A stale, changed, repeated or cancelled proposal writes nothing, and closing needs its own press.

**Sources** `tests/faults/repairs.test.ts`, `app/test/deliver-work.test.ts`, `app/test/pull.test.ts`, `app/test/deliver-close.test.ts`, `app/test/mcp.test.ts`, `ui/test/screens.test.tsx`.

**Evidence**

- app/test/deliver-work.test.ts:15, :120 and :144 check the exact destination and preview, reject changed or cancelled approvals and recompute the repair.
- tests/faults/repairs.test.ts:144 shows no writes from two expired attempts and one write after fresh approval.
- app/test/pull.test.ts:116, :137 and :292 check the revision, approved bytes and owner. Two presses produce one request.
- app/test/pull.test.ts:844 refuses a pull request from the agent and sends the person to the page. app/test/mcp.test.ts:158 leaves approval to the owner on the page.
- ui/test/screens.test.tsx:1355 checks Cancel. app/test/deliver-close.test.ts:15 requires a separate Close press.
- On 20 December on the installed app (4.3.0), an MCP client called propose-work. The page listed it as "From your agent. Not approved.", showed the exact preview, and made EO-17 only after Approve.
- The same day propose-work refused a pull request from the agent and named the page instead.

**Still missing**

- Edit a proposal before approval and show that only the new preview can be approved.
- Observe the same refusals through Rovo and MCP on the installed app.

## G-29

**NOT YET.** Two people can add and remove practice items safely. The app removes only unchanged items it made and names the ones it keeps. Jira may notify people in this space. Practice runs must stay out of counts of real use.

**Sources** `app/src/jira/practice.ts`, `app/test/practice.test.ts`, `app/test/metrics.test.ts`, `docs/numbers/practice.json`, `docs/runs/2026-12-18.md`, `ui/test/screens.test.tsx`, `ui/src/flow.ts`, `app/src/proof/check.ts`.

**Evidence**

- app/src/jira/practice.ts:266 and :478-486 request no assignee when Jira offers that field. The app adds no watchers. Neither creation nor removal (lines 673-689) turns off Jira notices.
- app/test/practice.test.ts:274-284 checks labels and the empty assignee. Lines 719 and 726 test simultaneous presses. Lines 772, 780 and 868 cover cleanup, changed items and separate batches for two people.
- docs/numbers/practice.json:2-12 and :51-54 record 60 items made and removed on 15 December.
- docs/runs/2026-12-18.md:8-15 and :44-50 record one-press removal on both free sites.
- app/test/practice.test.ts:287 and :380 cover filtered boards. ui/test/screens.test.tsx:336 and :370 cover later removal and retry limits.
- ui/src/flow.ts:1614-1615 resumes the sample check after setup. app/src/proof/check.ts:232 and :763 count live checks without a separate practice flag.
- app/test/metrics.test.ts:55-74 excludes simulated and deliberately broken runs. The owner's finished-check counter includes live sample checks.
- On 20 December on the new site, Remove the practice items left 0 of 60. In a second run one item was edited first. The page said "Removed 59. We left 1." and "ST-61 Somebody changed it." Jira kept ST-61 with the edit.

**Still missing**

- Preview cleanup by run id and repeat with two people on the installed app. Record which notices, if any, Jira sends when items are added or removed.
- Show that any count of real use excludes practice runs.

## G-30

**NOT YET.** The repository stays fit to be public: the secret scan over all history, the private-word scan before each push and a licence check of what we ship all pass, on every push.

**Sources** node scripts/gate.mjs (secrets, private-words, banned-characters), push hook on this PC, `LICENSE`, `scripts/lib/pre-push.mjs`, `scripts/gate.test.mjs`.

**Evidence**

- Run 50258544424 scanned 997 commits for secrets and 609 files for banned characters. The dependency audit covered 651 packages and allowed 15 known advisories.
- The hosted job did not run private-words. On Windows, private-words passed on 613 files and banned-characters passed on 610 files in the 18 December record.
- The local push hook runs scripts/lib/pre-push.mjs:12-40. It checks the outgoing commit and runs the private-word scan.
- scripts/gate.test.mjs:212, :268, :408 and :562 cover a planted key, private text, missing lists and a blocked push from another worktree.
- LICENSE:2-3 gives this project the Apache License, version 2.0.
- [#128](https://github.com/StephenSook/before-it-breaks/pull/128) adds a licence check to the heavy gate on every push: each npm package and each Rust crate the app ships must carry a licence on the allowed list, or a dated exception with its reason. The run for main at 1bc307f printed "licences ok 599 packages".

**Still missing**

- Confirm the private-word scan on every push. The local hook covers only pushes made with that hook installed.

The 15 December change calls for scans on every push because the repository is public.

## G-31

**NOT YET.** Someone new to the app finds the affected line, reads the diff, rejects or approves without retyping, and can tell advice, blocked writes and finished actions apart, on the installed page at a laptop size.

**Sources** `ui/e2e/journey.spec.ts`, a person new to the app, `ui/e2e/pull-request.spec.ts`, `ui/e2e/repositories.spec.ts`, `docs/runs/2026-12-18.md`, `ui/test/screens.test.tsx`.

**Evidence**

- ui/e2e/journey.spec.ts:23 and :37-81 take the keyboard route through the sample and a repository, patch download, approval and saved item.
- ui/test/screens.test.tsx:823, :1355 and :1599 show the diff, cancellation and a proposal awaiting approval.
- ui/e2e/pull-request.spec.ts:16 and ui/e2e/repositories.spec.ts:4 follow a submitted fix and an owner's repository list.
- docs/runs/2026-12-18.md:12-13 records the work item and panel on the installed app. It does not identify a first-time user.

**Still missing**

- Watch a new user find the line, read the diff and decide without retyping on the installed page at laptop size.
- Check that they can tell advice, blocked writes and completed actions apart.

## G-32

**NOT YET.** Every view says whether a result is live, recorded, stale, zero, capped or failed, with its date, revision and how much was checked, in the page, the chat, the tool output and the work item.

**Sources** `app/test/mcp.test.ts`, `app/test/deliver-panel.test.ts`, `web/e2e/proof.spec.ts`, `ui/test/labels.test.tsx`, `ui/test/repositories.test.tsx`, `web/e2e/receipt.spec.ts`, `docs/runs/2026-12-18.md`, `app/test/deliver-work.test.ts`, `app/test/receipt-card.test.ts`.

**Evidence**

- ui/test/labels.test.tsx:17 and :60 check labels for recorded, simulated, call-only and deliberately broken checks, plus dates for earlier results.
- app/test/mcp.test.ts:261 labels simulated runs. app/test/deliver-panel.test.ts:70 and :169 show dated results and exclude unrelated proofs.
- app/test/deliver-work.test.ts:476 keeps simulated checks out of work items. app/test/receipt-card.test.ts:17 requires a valid signature before naming the revision.
- web/e2e/proof.spec.ts:31 and :211 show the recorded proof and hide unconfirmed numbers. web/e2e/receipt.spec.ts:304 separates zero from a missing count.
- ui/test/repositories.test.tsx:97 and :148 keep partial reads out of the clean count. docs/runs/2026-12-18.md:32 records the checked pull request and revision.

**Still missing**

- Compare live, recorded, stale, zero, capped and failed results across the page, chat, tool and work item. Check date, revision and coverage in each.

## G-33

**NOT YET.** Every state works with a keyboard, at a narrow width and at 200 percent zoom, with focus returned, readable contrast and a text cue beside every colour.

**Sources** `ui/e2e/journey.spec.ts`, `ui/e2e/interaction.spec.ts`, `ui/e2e/colour.spec.ts`, `web/e2e/receipt.spec.ts`.

**Evidence**

- ui/e2e/journey.spec.ts:23, :37, :83 and :194 cover keyboard use, announcement order and focus return.
- ui/e2e/journey.spec.ts:241 doubles the text size on one result. ui/e2e/interaction.spec.ts:17 checks scrolling in short frames.
- ui/e2e/colour.spec.ts:111 checks contrast on the proof board and catches deliberately faint text.
- web/e2e/receipt.spec.ts:257 and :326 check a cross beside a wrong count and outcomes at phone and desktop widths.
- On 20 December the installed page worked at 200 percent zoom with the keyboard only: the focus ring showed, tabbing followed reading order, and the verdict, four counts and actions fit one screen.

**Still missing**

- Check every installed state at 200 percent browser zoom and narrow widths with the keyboard. Verify focus, contrast and text cues for colour.
- Listen to the announcements with a screen reader.

## G-34

**NOT YET.** After any failure the person learns what failed, who owns it, what was kept and the next step, and a retry redoes only the unfinished part.

**Sources** `ui/test/flow.test.ts`, `app/src/resolvers/filters.test.ts`, `app/test/deliver-work.test.ts`, `app/test/pull.test.ts`, `ui/test/repositories.test.tsx`, `docs/runs/2026-12-18.md`, `app/test/check.test.ts`, `app/test/practice.test.ts`.

**Evidence**

- ui/test/flow.test.ts:196, :226 and :502 cover the next step, timeout and repository error. Lines 380 and 402 retry a failed practice step and keep the batch.
- app/src/resolvers/filters.test.ts:114 and :152 keep earlier results or explain a failed first page. app/test/check.test.ts:129 resumes at the next read.
- app/test/deliver-work.test.ts:154 and :192 distinguish uncertain writes from refusals. app/test/pull.test.ts:551 checks for the comment before trying again.
- ui/test/repositories.test.tsx:224 continues after download timeouts. app/test/practice.test.ts:1087 names a site migration.
- docs/runs/2026-12-18.md:51-58 records the stuck wait. app/test/practice.test.ts:378 checks the stop reason and removal when all boards filter the batch.

**Still missing**

- Force a denied read, timeout, partial page, failed comment and lost save on the installed app.
- For each, check the cause, owner, retained work, next step and retry of only unfinished work.
