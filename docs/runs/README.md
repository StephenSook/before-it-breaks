# Checks on a real Jira

Each file here is made by `scripts/save-runs.mjs` from the app's own log. Nobody types a number into it.

## 14 December 2026, five checks

The sample app in `sample/`, build `e0d1a3c`, one board with 4,641 items in its backlog on a real Jira Cloud site.

| What | Result |
|---|---|
| The old code and the repaired code | Same answer, 5 of 5 |
| Only the address changed | Another answer, the same one both times, 5 of 5. Jira's new call gives 50 rows and no total |
| Our own count, one item at a time | 4,641, 5 of 5 |
| One item and one count hidden on purpose | Caught, 5 of 5 |
| Time from the start of a check to its result | 11.8 to 15.1 seconds |
| Requests to Jira that failed | 0 |

What this does not show: another app, another board, another site, or a wrong repair made on purpose. The tests do that against a pretend Jira.
