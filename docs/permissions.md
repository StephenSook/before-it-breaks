# What the app asks for, and why

The app asks for access to Jira, its own storage and Teamwork Graph.
The tables list the permissions and outside addresses in [the Forge manifest](../app/manifest.yml).
A test compares this page with `app/manifest.yml`. If one has a permission that the other does not, the test fails.

Every Jira read and write is made as the signed-in person. The app can never see or change more than that person can.

## Jira

| Permission | What uses it |
|---|---|
| `read:board-scope:jira-software` | Lists your boards, reads the work items on a board and in its backlog, and asks Jira how many there are |
| `read:sprint:jira-software` | Lists the sprints of a board and reads the work items in a sprint |
| `read:epic:jira-software` | Lists epics and reads the work items in an epic, or in no epic |
| `read:issue-details:jira` | Reads the work items that those board, sprint and epic calls give back |
| `read:jql:jira` | Lets the sprint and epic calls use a search filter |
| `read:project:jira` | Goes with the list of boards, which names the project of each board |
| `read:jira-work` | Searches and counts work items, reads one work item, lists projects, and reads your saved filters. When Jira's answer to adding a receipt link is lost, it reads that link back once |
| `read:jira-user` | Reads who is signed in, so that a result belongs to one person |
| `read:app-user-token` | Lets the remote agent read the work item, its receipt link and who you are, with your Jira access |
| `write:jira-work` | Makes a work item after you approve it. Moves it to Done when you confirm after a fresh check of the repair and the shipped commit. Adds a receipt link to new items with a signed check. Saves the result, proof ID and check time on the item for the workflow. Adds and removes practice items when you ask |
| `storage:app` | Keeps your scans, results and receipts in the app's own storage inside Atlassian. The files of a scan can be used for 24 hours and are gone within 3 days. A short summary of your latest scan, without any code, stays for 90 days, like your results. Also counts how much each person asks of Jira in an hour, so that one person can not use up what everybody shares. A count of a saved filter that you asked for stays for 90 days |

Jira sends agent requests to `https://beforeitbreaks.vercel.app`.
The agent checks the receipt there. It stores no work items and makes no changes in Jira.
Atlassian's documentation says people can @mention an enabled agent instead of the app's system user. On our sites the agent answered in Rovo chat, and Jira did not offer it for @mention or for assigning work.
This change affects every app version in that environment.

The [14 December checks](runs/README.md) read a real Jira backlog.
The [16 and 18 December runs](runs/2026-12-18.md) cover practice items, a work item and its receipt link.
These runs do not show each permission in isolation.

If Jira loses its reply after adding a link, the app reads the link back once.
[The test](../app/test/graph.test.ts) covers a lost reply with a simulated Jira.
The live runs show the panel reading the link from Teamwork Graph. They do not record a lost reply.

## Teamwork Graph

Jira puts the links of a work item into Teamwork Graph by itself. The app never writes to the graph.
It only reads, as you, from the panel on a work item and from the Receipts list on the page, and waits at most four seconds for an answer.
We read a receipt link back this way on a real Jira site on 15 December 2026.

| Permission | What uses it |
|---|---|
| `read:graph:issue:jira` | Finds that work item in Teamwork Graph |
| `read:graph:issue-remote-link:jira` | Reads the links of that work item, to show that the graph holds the receipt link we added, unchanged |

## Your last scan

Only your account on this Jira site can read your summary. It lists calls, file names, line numbers and dates.
We also keep a reference to your last check. Neither record contains source code.
The `next-breaks` tool reads only the app's storage and catalogue. It reads no Jira work items.
Each basic question in Rovo uses [10 Rovo credits](https://support.atlassian.com/rovo/docs/rovo-usage-limits/) from your site's allowance.

## What two receipts reveal

Anyone can compare the codes to see whether two receipts came from the same Jira site.
For that site, they can also tell whether the same person ran both checks.
These codes do not identify the site or the person.

Jira sends the full receipt link to the app to make a card. The app checks the signature locally and does not log the link.

## Your saved filters

The app reads the saved filters that you can see, to find the ones that a change at Atlassian reaches.
It reads at most 1,000 filters, and it says how many it did not read.
The search text of a filter is looked at and dropped. It is never saved, logged or sent to your browser.

When you press "Count now", the app asks Jira how many work items a filter finds, and keeps that count for 90 days.
Only your account on this Jira site can see it. We keep the number, the time and a scrambled form of the search text.
Nobody can turn that form back into the text. It only tells us whether the search is still the same.
We keep no search text and no filter name.

## Outside addresses

| Address | What uses it |
|---|---|
| `api.github.com` | Lists a GitHub user's or organization's public repositories without reading Jira data. Reads a public repository when you give its address, and opens a pull request when you ask for one. At the sample's limit of 20, it can comment on and close its own requests over 24 hours old. |
| `codeload.github.com` | GitHub sends the files of that public repository from here |
| `github.com` | Reads the list of branches and tags of that public repository |
| `bitbucket.org` | Reads a public Bitbucket repository when you give its address. We only download it |
| `developer.atlassian.com` | Reads Atlassian's public list of Jira calls, once a day. We send nothing |
| `dac-changelogs.services.atlassian.com` | Reads Atlassian's public list of changes, once a day. We send nothing |

## What we don't ask for

- No permission for Confluence or Bitbucket. From Bitbucket we only download public code, with no account. The separate [GitHub App](pull-requests.md) needs access to open a pull request.
- No permission to manage Jira, its projects, its workflows or its settings.
- No unsafe permission for scripts or styles on our pages.
- The tools for coding agents need no extra permissions. The sample check reads Jira as you and saves the result in the app.
