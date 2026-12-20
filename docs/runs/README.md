# Checks on a real Jira

`scripts/save-runs.mjs` makes the JSON files from the app's own log. The Markdown notes record what we saw on the sites.

## 14 December 2026, five checks

The sample app in `sample/`, build `e0d1a3c`, one board of Atlassian's demo data with 4,641 items in its backlog, on a real Jira Cloud site.

| What | Result |
|---|---|
| The old code and the repaired code | Same answer, 5 of 5 |
| New address, no repair | Another answer, the same one both times, 5 of 5. Jira's new call gives 50 rows and no total |
| Our own count: we ask for the id of every item and count the ids | 4,641 ids, none twice, 5 of 5 |
| One item and one count hidden on purpose | Caught, 5 of 5 |
| Time from the start of a check to its result | 11.8 to 15.1 seconds |
| Requests to Jira that failed | 0 |

What this does not show: another app, another board or another site. The tests do that against a pretend Jira.

## 14 December 2026, eight checks with the repair broken on purpose

The same sample, board and site, code `a1f8ea8` with three extra buttons on the page to start these checks. One check of the whole repair, then seven of a repair that we broke ourselves. Jira's answers are live in all eight.

| What we broke | Result |
|---|---|
| Nothing | Same answer |
| The first item is missing from the list. Both totals still say 4,641 | Another answer, both times: the first key is `PLAT-33256` and not `PLAT-33255` |
| The length of one page is shown as the total | Another answer, 5 of 5: 50 and not 4,641 |
| The repaired code asks about the next board | Not proven: the old and the new code asked different questions |

None of the seven read "same answer". The record is `2026-12-14-broken-on-purpose.json`.

## 16 December 2026, MCP tools

The [MCP run](2026-12-16-mcp.md) lists the tools that answered and the protocol header that worked.

## 16 and 18 December 2026, checks on the installed app and the public page

The [live runs](2026-12-18.md) cover the free sites, the two example pull requests, the repository list and the receipts.
They also record the fix for the wait on a filtered board and the old call's reply.

## 19 December 2026, rollback and production checks

The [run note](2026-12-19.md) follows the sample check after rollback from the Forge log to its receipt.
It also records the checks before each build, the MCP version on development and the watch page on production.

## 20 December 2026, MCP run-check

The [run note](2026-12-20-mcp.md) records `run-check` from an MCP client and from Rovo, and `get-proof` on the same proof id.
