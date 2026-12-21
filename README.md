# Before It Breaks

**Your app can look fine and still tell your customers the wrong number.**

Atlassian retires old Jira calls. The new call often answers "200 OK" and leaves something out. On a test board of Atlassian's demo data, the old call says 4,641 items are waiting. The new one sends 50 rows and no total. Nothing turns red. The app is just wrong.

Before It Breaks is a Jira app for people who make Jira apps. It finds those calls in your code, writes the repair, and then asks your own Jira the same question with the old code and the repaired code. You see whether the answer is the same, and you get a signed receipt that anyone can check.

![In Jira: the repaired version gives the same answer, then the app hides one item and catches it](docs/images/caught-loop.gif)

| A fix that only changes the address | The repair | One item hidden on purpose |
|---|---|---|
| ![DIFFERENT ANSWER: the fix loses the total](docs/images/different.png) | ![SAME ANSWER: the repair matches the old code and our own count](docs/images/same.png) | ![CAUGHT: the check notices the missing item](docs/images/caught.png) |

Screens from the installed app on a real Jira Cloud site, checking two pull requests on a public sample repository.

## Install it on your Jira

**[Install Before It Breaks](https://developer.atlassian.com/console/install/19d68ee0-6bcf-4267-b66d-f8e806285716?signature=AYABeFWu27trk1jAjWLe3VAuCecAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBGUxBh2iUIFaVfiZ%2Bd%2FJA3AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJON3LTXVCWsxdiTvQIBEIA7dznQPchuK18QqzsZngdW5VQCY53XoERYJmRtBraibplEGmKYbBPQp%2B1%2FF5UMmDWOzVyNommncJYR4OUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFVfKGaI9M2Xl2xuKheZgElAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMEyI%2FI0ox3qroeDPSAgEQgDscbTXPHRxei%2B7Na57iW5JBoKJpFgCIf90xf7Y0XPsiHTvUr%2BJcSLABWhHe8c8CgIVMhonOq2MaYmT4ywAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARDhRKGuaAzpSAx59rg%2BLWkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy4iRBu3Uxast%2BNqjECARCAO0Pzhc25eTTCIB9tghyzqm3rz6mCc%2FzDdyop0fAgD3OYxFxHLkhej1YGB9ouCo%2BhS2nrLDZzAakxGmrAAgAAAAAMAAAQAAAAAAAAAAAAAAAAAGpRFQTkjGY7FEgsGDdD4oD%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKw648qN43gIjN0Djr1s62KtA4NSZUrqyM8d3ArAjUBHwrBrk3qUqA%2Fca%2FRWDU1rJGtXNfosW3gDI4TlJkHbDS%2FNA0%3D&product=jira)** on any Jira Cloud site where you are an admin, also a free one. Then open **Apps**, **Before It Breaks** and press **Show me on a sample app**. An empty Jira gets 60 practice items with one press, and one press takes them away. The steps, the permissions and what we keep: [docs/install.md](docs/install.md).

## See it without an account

| | |
|---|---|
| Paste a file and see the repair | [beforeitbreaks.vercel.app](https://beforeitbreaks.vercel.app). The engine runs in your browser. Your code stays on your computer |
| A repair it opened on GitHub | [backlog-brief, pull request 3](https://github.com/StephenSook/backlog-brief/pull/3) has the receipt link. Example pull requests can close after a day by design to make room for new ones. |
| Checks on a real Jira, request by request | [docs/runs](docs/runs/README.md) |

## Receipt apps

Scan a printed receipt or choose **Read a photo**. The [phone apps](mobile/README.md) check the signature offline.

- Android users can download `bib-receipts-1.0.0.apk` from GitHub release `v3.13.0`.
  Its `SHA-256` is `4b92dec2fab81daaadabad1a64d7b997808f543ec9a66d99ece7e5100a33eee6`.
- The iPhone app `1.0` has gone to App Store review. We ran the same build on a real iPhone first.

## Connect an MCP client

We tested Codex CLI `0.177.3`.

First ask the site admin to turn on **Expose tools to MCP-compatible apps** for Before It Breaks.
Then run these commands in order.

```sh
codex mcp add before-it-breaks --url https://mcp.atlassian.com/forge/19d68ee0-6bcf-4267-b66d-f8e806285716
codex mcp login before-it-breaks
```

Sign in through Atlassian in the browser and choose your Jira site.
Ask "What breaks next in my app?"

We checked the tools on 16 December 2026 with a Streamable HTTP client sending `MCP-Protocol-Version: 2025-03-26`, but Atlassian's gateway may refuse clients that send a newer version ("Protocol or method header mismatch").
On 20 December 2026, Codex CLI called `run-check` and got **SAME ANSWER**, and `get-proof` gave back the same proof id.

`get-proof` takes the proof id shown under **Details** on the result or returned as `proofId` by `next-breaks` or `run-check`.

## How one check works

**Check all repositories** finds retiring Jira calls and their dates across up to 30 public GitHub repositories.

Already have a fix? Choose **Check a fix** and paste a public GitHub pull request. We run its version on your Jira beside the old function, an address-only change and a one-by-one count. The signed receipt names the repository, the pull request and the exact commit we ran.

When the app has 20 open sample pull requests, it can close those over 24 hours old, oldest first.

```mermaid
flowchart LR
  code["Your code<br/>pasted, a folder or a public repository"] --> find["Finder<br/>reads the syntax tree, in Rust"]
  list["Atlassian's own dates<br/>from its API specs and changelog"] --> find
  find --> repair["Fix<br/>a recipe or your pull request"]
  subgraph jira["Inside your Jira, on Forge"]
    repair --> box["Sealed box<br/>runs your function, reads only"]
    box --> old["Old code"]
    box --> swap["New address, no repair"]
    box --> new["The proposed fix"]
    own["Our own count<br/>asks for every id"]
    old --> judge{"Same answer?"}
    swap --> judge
    new --> judge
    own --> judge
    judge --> hide["Test: hide one item.<br/>Does the check notice?"]
  end
  hide --> receipt["Signed receipt"]
  receipt --> out["After your yes:<br/>a work item, a pull request or a patch"]
```

The result is one of three words: **SAME ANSWER**, **DIFFERENT ANSWER** or **NOT PROVEN**. Code decides it. No AI model takes part. When something could not be tested, the word is NOT PROVEN and the page says why.

Once a day the app reads Atlassian's lists again and shows what changed since you last looked.

## What we measured

| What | Result | Where it comes from |
|---|---|---|
| Public Jira apps that still use a call whose last day has passed | 184 of 926, one in five | [docs/numbers/public-apps.json](docs/numbers/public-apps.json), made by `scripts/public-apps.mjs` |
| Public Jira apps that use a call which stops on 30 January 2027 | 17 of 926 | the same file |
| Our sample app on a real board of Atlassian's demo data, 4,641 items | Same answer, 5 of 5, in 11.8 to 15.1 seconds | [docs/runs](docs/runs/README.md) |
| A repair that we broke on purpose, in three ways | Never called the same, 7 of 7 | the same page |
| Is the new answer complete, apart from the total? | Yes, to the last character, on two boards and one sprint | [docs/live-facts.md](docs/live-facts.md) |

We can't say how many of those public apps are still in use.

## What it does not do

- It does not repair every call. When it can't, it names the call, the line and the reason, and changes nothing.
- The finder can miss a Jira call when a helper passes the address to another function. When the address is written in the code, the scan lists it at its line for you to check by hand.
- On other people's code it often names the call and the date but cannot run the function when it needs inputs only its maker knows.
- It can repair some Confluence reads by content ID, space key, or page title and space key. Content IDs must belong to pages or blog posts.
- This app runs in Jira only. Confluence repairs are **NOT PROVEN** on your site. We checked them on [recorded answers from our test site](docs/runs/confluence-2026-12-21.md).
- It reports retiring Bitbucket calls and Confluence writes without repairing them.
- We ran it as site admins and with one outside tester on their own site. We have not watched a regular member with less Jira access use it.
- It reads JavaScript and TypeScript. It does not read code that builds an address while it runs. It lists those places.
- A signed receipt records the result and time of one check. It cannot tell you whether the result still holds.
- A row on the **Receipts** screen shows that the work item carries a receipt our app signed. The receipt names what it checked. It does not prove that the work item is about that check.
- Version 1 code receipts, call-only receipts and pull request receipts omit the Jira call addresses.
- It never changes your code by itself and never merges. A person approves every work item and every pull request.

## Atlassian parts it uses

| Part | What you do or see |
|---|---|
| Jira page (`jira:globalPage`) | Open **Apps**, then **Before It Breaks**. Press **Show me on a sample app**. |
| Full page (`global:fullPage`) | Open the same app in a full page to check your code. |
| Work item panel (`jira:issuePanel`) | Open **Before It Breaks** on the work item to see the check. |
| Receipt agent (`rovo:agentConnector`) | In Rovo chat, pick **Before It Breaks Receipts** and send a work item key. It checks that item's signed receipt from our own server. |
| Rovo agent (`rovo:agent`) | [On a work item](docs/try-it.md#ask-the-agent-about-a-work-item), open **Agents** and choose **Before It Breaks**: it checks the item's signed receipt. Ask "What breaks next in my app?" to see the next retiring call from your last scan, or "Check the sample app on my Jira" to run the check. On a result, press **Ask the agent about this check**. |
| Rovo skill (`rovo:skill`) | Give the agent a proof id to read a saved result with `get-proof`. |
| Actions (`action`) | Run the sample check, check calls, get or check a repair, read a proof, check a work item's receipt, see what breaks next or propose work for approval. |
| MCP tools (`rovo:mcp`) | The same eight actions for an MCP client. Ask it to "check the sample on my Jira" with `run-check`, or to check a work item's receipt with `check-receipt`. Approve or reject proposed work in Jira. |
| Forge functions (`function`) | The page runs your check. Other functions answer tool requests, read lists and make receipt cards. |
| Teamwork Graph | The panel tells you whether the graph has the same receipt link as the work item. **Receipts** lists the work items on your site that carry one of our receipts, each read back from the graph as you. |
| Smart link (`graph:smartLink`) | Paste a receipt link into a Jira comment to see a card with the result. |
| Daily trigger (`scheduledTrigger`) | Open the watch page to see changes in Atlassian's lists. |
| Jira Automation | Set up a [weekly rule](docs/try-it.md) with **Use agent** to put the answer in a comment. |
| Forge metrics | The app sends the owner counts of finished checks, results and hidden items caught. |

The [manifest](app/manifest.yml) lists the modules and permissions. You set up the Automation rule in Jira.
[The check code](app/src/proof/metrics.ts) defines the counters.

## What it asks for

Every permission, and the part that uses it: [docs/permissions.md](docs/permissions.md). It reads Jira as you, so it can't see more than you can. One exception: when your own code calls Jira as the app (`asApp`), the call-only check replays that call the way your code makes it. Connect a repository: [docs/pull-requests.md](docs/pull-requests.md). Use it from a coding agent: [skills/before-it-breaks](skills/before-it-breaks/SKILL.md).

## Scan from the command line

Use `bib scan src` for a JSON report, `bib scan -` for a JSON request on standard input,
or `bib scan src --sarif bib.sarif` for a summary and a SARIF file.
The `untraced` SARIF rule marks retiring addresses that need a manual check as notes.
Only the SARIF command fails a complete scan for stopped or soon-stopping calls.
The JSON commands report those calls without changing their exit status.
Add `--strict` to any form to fail on untraced addresses too.
See [CLI exit codes and matching limits](docs/use-in-ci.md).

## Build and test

Use Node 24 to match Forge and CI. Install Rust with the version in `rust-toolchain.toml`, and Gitleaks for the key scan. CI installs the Gitleaks version named in `.github/workflows/checks.yml`.

```
npm ci
node scripts/gate.mjs light
```

On your own copy, the private word check and the Forge lint say "not run here". They need the maker's computer.

| Folder | What is in it |
|---|---|
| `crates/` | The finder, the repairs, the judge and the receipt, in Rust |
| `packages/catalogue` | Every retiring call with its dates and the page each date came from |
| `packages/sandbox` | The sealed box that runs your function |
| `app/`, `ui/` | The Forge app and its page |
| `web/` | The public page and receipt checker |
| `mobile/` | The Android and iPhone apps that read receipt squares |
| `eval/` | The study of calls the finder caught and missed in public code |
| `skills/` | Instructions for the Rovo agent and MCP clients |
| `sample/` | The small app we test on. It keeps an old call on purpose |
| `tests/oracle` | A second checker in Python, written apart, that must agree with the first |

The tests run against a pretend Jira in `tests/mock-jira`. The runs in `docs/runs` are from a real one.

Once a day a workflow checks every public page, the receipt checker, the install link and the old Jira call, and fails when one of them stops working: [docs/monitor.md](docs/monitor.md).

What each check on the product covers, what is still missing and where its proof is: [docs/gates.md](docs/gates.md).

## License

[Apache-2.0](LICENSE)
