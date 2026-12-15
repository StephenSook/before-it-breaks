# Checks on a real Jira

Each file here is made by `scripts/save-runs.mjs` from the app's own log. Nobody types a number into it.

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
