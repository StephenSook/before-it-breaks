# Backlog Brief

A small Jira app of our own. It says how many items wait in a board's backlog and shows the first 50.

It makes three calls to Jira:

| Call | Where | What happens to it |
|---|---|---|
| A board's backlog, with its total | `src/backlog.js` | Atlassian stops it on 30 January 2027. The new call sends no total |
| One item | `src/lookups.js` | Stays |
| The list of projects | `src/lookups.js` | Stays |

Before It Breaks reads this app when somebody presses "Show me on a sample app". We leave the old call in on purpose.
