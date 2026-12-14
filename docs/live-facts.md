# Live facts

We asked Jira Cloud these questions on 14 December 2026, between 05:28 and 06:14 UTC, because the documentation did not settle them. Everything was a read. Nothing in Jira was made, changed or deleted.

- **Where.** A throwaway Forge app on our own test site, as the signed-in person, unless a row says otherwise. Facts 12 and 14 were also read from outside Forge with that person's own sign-in.
- **What it holds for.** One site, one day, data nobody was editing. Run it again before you rely on it.
- **Board A** has 31,153 items and 4,641 in its backlog. Boards B, C and D are small.

## Short answers

| # | Question | Answer |
|---|---|---|
| 1 | Does the count call answer the signed-in person? | Yes. It equals the old `total` on both lists we tried |
| 2 | What does one call cost in points? | **Not known.** Jira does not print it. Show no point number |
| 3 | New search by POST with `startAt`, or `expand` as a list? | Both are refused with 400 |
| 4 | `maxResults=0`? | The new search says 400. **The new board call ignores it and sends 50 items** |
| 5 | Does `parent = null` count what the "no epic" call lists? | **No.** 24 against 1,086 |
| 6 | Ed25519 signing in a Forge function? | Yes, with Node's own `crypto` |
| 7 | Our MCP tools from an outside client? | Not settled. Two steps are left, and a person must do both |
| 8 | New board call with `fields=id` and `maxResults=5000`? | Yes. 4,641 ids in one page, 3.3 to 3.8 s |
| 9 | Is the order steady? | Yes, three reads out of three |
| 10 | Are the shutdown headers still sent? | Yes, on all 5 of the 8 old calls we read. The date is 30 January 2027 |
| 11 | 1,024 MB of memory? | Yes, and the box starts twice as fast |
| 12 | Is the rest of the answer the same, old against new? | Yes, to the last character, when the page size is the same |
| 13 | Old workflow search with our read permissions? | No. It asks for more |
| 14 | How does a list end when the last page is full? | With one more page that is empty |

## Limit headers

Every answer with status 200 from Jira carried the same four, with other numbers:

```
ratelimit-policy: "global-app-quota";q=65000;w=3600, "jira-burst-based";q=100;w=1
ratelimit: "global-app-quota";t=844, "jira-burst-based";r=348;t=1
x-ratelimit-limit: 350
x-ratelimit-remaining: 348
```

`q` is the allowance, `w` the window in seconds, `t` the seconds until it starts again, `r` what is left. The hourly part never showed an `r`. Two groups have another burst limit: 300 for the search count, 200 for the new search by POST. The last two headers are about the burst limit of one second, not about the hour. So `x-ratelimit-remaining` is not "points left".

## 1. The count call, as the signed-in person

| Request | As | Old `total` | Count | Status | Time |
|---|---|---|---|---|---|
| `GET /rest/software/1.0/board/{A}/backlog/approximate-count` | person | 4,641 | 4,641 | 200 | 365 ms |
| same | app | 4,641 | 4,641 | 200 | 282 ms |
| `GET /rest/software/1.0/board/{A}/issue/approximate-count` | person | 31,153 | 31,153 | 200 | 310 ms |
| same | app | 31,153 | 31,153 | 200 | 213 ms |
| `POST /rest/api/3/search/approximate-count` with `created >= "2000-01-01"` | person | none | 48,251 | 200 | 499 ms |
| same | app | none | 48,266 | 200 | 298 ms |

Read 05:45:54 to 05:45:58 UTC, and again at 06:06 with the same numbers. Atlassian calls the number approximate, so we do too. The last two rows ask the same question and differ by 15. The person and the app do not see the same items.

## 2. What one call costs

**Plain answer: we could not measure it.** The header prints the points left only when less than about 20% of the hour is left. It never did.

What we tried: in one clock hour we read 53 large pages, 263,205 items in all. At the published price (1 point for the call and 1 for each item) that is about four times the allowance of 65,000. Every answer was 200, with no 429 and no `r`.

So a large page cost this app less than about 1,000 points on average (52,000 divided by 53), or the counter runs late. We can't tell which. Keep the 10,000 limit as our own choice, and show no point number.

| Request | Status | Before | After | Time |
|---|---|---|---|---|
| Old page, 50 items | 200 | `"global-app-quota";t=539` | `t=538` | 413, 432, 422 ms |
| New page, 50 items | 200 | `t=538` | `t=537` | 343, 524, 464 ms |
| Board count call | 200 | `t=537` | `t=536` | 260, 204, 310 ms |
| Search count call, POST | 200 | `t=536` | `t=535` | 229, 250, 205 ms |
| One page of 4,641 ids | 200 | `t=534` | `t=534` | 3,505 ms |

Read at 05:51 UTC. Only the clock moves.

## 3. The new search by POST

`POST /rest/api/3/search/jql`, 05:45:58 UTC.

| Body | Status |
|---|---|
| `jql`, `maxResults`, `fields` (control) | 200 |
| the same and `startAt: 0` | 400 |
| the same and `startAt: 2` | 400 |
| the same and `expand: ["names","schema"]` | 400 |
| the same and `validateQuery: "strict"` | 400 |
| the same and a made-up name | 400 |
| the same and `expand: "names,schema"` (control) | 200, with `names` and `schema` |

Every 400 says only `Invalid request payload. Refer to the REST API documentation and try again.` It does not say which name is wrong. A GET with `startAt=2` is different: it answers 200 and sends the first page again.

## 4. A page of zero items

| Request with `maxResults=0` | Status | What came back |
|---|---|---|
| `GET /rest/api/3/search` (old) | 410 | `The requested API has been removed. ...` |
| `GET /rest/api/3/search/jql` | 400 | `The max results parameter has to be between 1 and 5,000.` |
| `POST /rest/api/3/search/jql` | 400 | the same text |
| `GET /rest/agile/1.0/board/{A}/backlog` (old) | 200 | 1 item, `maxResults: 1`, `total: 4641` |
| `GET /rest/software/1.0/board/{A}/backlog` (new) | 200 | **50 items**, `isLast: false` |

Read at 05:46:01 UTC. Code that used `maxResults=0` to read only the total must go to the count call. A repair that keeps `maxResults=0` breaks loudly on search and quietly on boards.

The new board call also accepted `maxResults=5001` without an error.

## 5. Counting items with no epic

We compared the ids, not only the numbers. `GET .../board/{id}/epic/none/issue` (old and new) against `GET /rest/software/1.0/board/{id}/issue` with each query. All 200, 06:06:56 to 06:07:08 UTC.

| Board | "No epic" call, old and new | `parent = null` | `"Epic Link" is EMPTY` |
|---|---|---|---|
| A | 1,086 | 24 | 1,086, same ids |
| B | 21 | 13 | 21, same ids |
| C | 14 | 14 | 14, same ids |
| D | 4 | 1 | 4, same ids |

`parent = null` leaves out sub-tasks, and items whose parent is not an epic. On board C there were none of those, so it looked right.

For the whole site it is worse. `GET /rest/agile/1.0/epic/none/issue` says 18,134. `parent = null` counts 16,613. `"Epic Link" is EMPTY` gives 18,154: the same 18,134 and 20 epics that the call leaves out.

**What to do.** Never use `parent = null` for this count. `"Epic Link" is EMPTY` was right on four boards out of four and wrong for the whole site. Refuse the site-wide count. For a board, either refuse, or use it and let our own count decide. We did not test a site without the Epic Link field.

Two neighbours were right every time: `parent = {epicId}` on 12 epics and `sprint = {sprintId}` on 5 sprints, read from outside Forge.

**Permission.** The four epic calls need `read:epic:jira-software`. Without it, `asUser()` does not give back a 401. It throws `NEEDS_AUTHENTICATION_ERR: Authentication Required`. `asApp()` gives back 401 with `Unauthorized; scope does not match`.

## 6. Signing

Node 24.24.0, OpenSSL 3.5.10, inside the Forge function, 05:46 and 06:06 UTC. No request to Jira.

- Signing test 2 of RFC 8032 gives the published 64 bytes. About 0.5 ms.
- The signature is accepted by `crypto.verify` and by WebCrypto. With one changed byte in the message, both refuse it.

No extra package is needed.

## 7. Our MCP tools from an outside client

Where it stands:

1. The test app with one `rovo:mcp` tool is deployed again and up to date on the test site, in the development environment.
2. The address `https://mcp.atlassian.com/forge/{appId}` is there. Without a sign-in it answers `401 {"error":"invalid_token"}` and points to an OAuth sign-in. A made-up app id gets the same answer, so this proves nothing about our app yet.
3. The switch exists for a development app too: Atlassian Administration, the site, Connected apps, the app, Details, at the bottom, "Expose tools to MCP-compatible apps". It is off.

Two steps are left for a person: turn the switch on, and approve the outside client on the OAuth screen. The address asks for wide rights there, such as writing to Jira and Confluence, so we did not approve it ourselves. Then ask the client for its list of tools.

## 8. One big page

`GET /rest/software/1.0/board/{A}/backlog?fields=id&maxResults=5000`

| Run | Status | Items | Time in the function | Size |
|---|---|---|---|---|
| 05:46:10, :14, :18 | 200 | 4,641, all different, `isLast: true` | 3.8, 3.3, 3.5 s | 984 KB |
| 06:07:10, :14, :18 | 200 | the same | 3.6, 3.5, 3.5 s | 984 KB |
| 48 pages of 5,000 from the whole board | 200 | 5,000 each, `isLast: false` | 3.6 to 6.5 s | 1,054 KB |

So our one-by-one count of this backlog is **one call of about 3.5 s**. Its cost in points is not known (fact 2). With `fields=id` each item still has `id`, `key`, `self` and `expand`. Four to six pages fit in one page call of 25 s.

A page can be shorter than you asked. The new search with `maxResults=5000` and two more fields sent only 100 items a page. So never read a short page as the end.

## 9. Order

The same page three times, `fields=id&maxResults=50`, 05:46:03 to 05:46:09 UTC, and again at 06:06. All 200.

| Page | Same items, same order |
|---|---|
| Old call, first page | 3 of 3 |
| New call, first page | 3 of 3 |
| Old call, `startAt=50` | 3 of 3 |
| New call, the same `nextPageToken` three times | 3 of 3 |
| Old against new, first page and second page | same |
| First page against second page (control) | different, as it must be |

The page of 4,641 was also in the same order in all 8 reads. A busy board was not tested.

## 10. The shutdown headers

Word for word, 05:46 to 06:06 UTC, status 200 each time:

```
deprecation: @1777593600
sunset: Sat, 30 Jan 2027 00:00:00 GMT
link: <https://developer.atlassian.com/changelog/#CHANGE-3193>; rel="deprecation"; type="text/html"
```

`@1777593600` is 1 May 2026. Seen on five of the eight old calls: backlog, board, sprint, board "no epic" and site-wide "no epic". The other three were not read. The new backlog call sends none of the three headers.

## 11. Memory

`memoryMB: 1024` is accepted, for the whole app or for one function. 1,024 MB is the published limit. Two functions of the same version ran the same code. The middle value of each:

| | 512 MB | 1,024 MB |
|---|---|---|
| First start of a box in a new instance (6 each) | 581 ms | 291 ms |
| Next start, same instance (11 each) | 229 ms | 113 ms |
| A loop of 2,000,000 steps in the box, first | 2,100 ms | 1,040 ms |
| The same loop, later runs | 825 ms | 382 ms |
| What the browser waited for, first call | 3.5 to 4.4 s | 2.6 to 3.3 s |

"Start" is compiling the engine, starting the thread and the first line of code. The process used 110 to 131 MB in both, so the gain is processor time, not memory. Twice the memory for half the time should cost about the same.

## 12. The whole answer, old against new

We read the old call, the new call and the old call again, on the backlogs of boards A and B and on one sprint (`/sprint/{id}/issue`). All 200, 06:06:42 to 06:06:54 UTC inside Forge, and 05:54 from outside.

**The items are the same to the last character.** 50 of 50, 7 of 7 and 37 of 37: every field, link, picture address, custom field and the `expand` text inside each item, in the same order. With all fields and with three chosen fields. The old call read twice also agreed with itself.

**The names around the list are not.**

| Answer | Names at the top, in this order |
|---|---|
| Old | `expand`, `startAt`, `maxResults`, `total`, `issues` |
| New, more to come | `expand`, `issues`, `nextPageToken`, `isLast` |
| New, the last page | `expand`, `issues`, `isLast` |

So code that gives back the whole body always differs, unless the repair puts `startAt`, `maxResults` and `total` back and takes `nextPageToken` and `isLast` out.

**The top `expand` text turns round with the page size.**

| Page | Old | New |
|---|---|---|
| 2 items or more | `schema,names` | `schema,names` |
| exactly 1 item | `names,schema` | `names,schema` |
| `maxResults=0` | `names,schema` (1 item) | `schema,names` (up to 50 items) |

It was steady in every read we made of each size. Old and new agree as long as both send the same number of items. A repair that changes the page size can change this text.

Links start with `https://api.atlassian.com/ex/jira/` inside Forge and with the site's own address outside. Compare only answers that were read the same way.

## 13. The old workflow search

Permissions on the app: `read:board-scope`, `read:sprint` and `read:epic` for Jira Software, and `read:issue-details`, `read:jql`, `read:project`, `read:workflow`, `read:jira-work` and `read:jira-user` for Jira. 06:06:54 UTC.

| Request | As | Answer |
|---|---|---|
| `GET /rest/api/3/workflow/search` | person | throws `Authentication Required`, no status |
| `GET /rest/api/3/workflow/search` | app | 401 `{"code":401,"message":"Unauthorized; scope does not match"}`, no limit headers |
| `GET /rest/api/3/workflows/search` (control) | person, app | 200, `total: 108` |

The new workflow search answers with our permissions. The old one does not, so we can't compare the two live without asking for more.

## 14. How a list ends

We asked for pages of exactly N items, or a part of N, and followed every token. 108 pages, all 200, 06:13 UTC, from outside Forge.

| Call | N | Page size | The last pages |
|---|---|---|---|
| New board backlog | 7 | 7, and 1 | full, `isLast: false`, token. Then **empty**, `isLast: true`, no token |
| New board "no epic" | 14 | 14, and 7 | the same |
| New board list | 47 | 47 | the same |
| New sprint call | 37 | 37, and 1 | the same |
| New epic call | 9 | 9, and 3 | the same |
| `GET /rest/api/3/search/jql` | 37, 13 and 9 | N, 3 and 1 | the same |
| Each of them | N | N + 1 | one page, `isLast: true`, no token |
| An empty list | 0 | 50 | one empty page, `isLast: true`, no token |

- `isLast` was on every page.
- We never saw `isLast: false` without a token, and never `isLast: true` with one.

So a loop may stop on either sign. It must accept an empty last page, and it must not stop because a page is full or short.

## Run it again

The code is in `scripts/live-facts`. It can only read: `app/src/door.js` refuses everything but GET and two read-only searches, and a test proves it.

```
LIVE_FACTS_APP_ID=... LIVE_FACTS_BACKLOG_BOARD=1 LIVE_FACTS_SECOND_BOARD=2 LIVE_FACTS_SPRINT=1 LIVE_FACTS_EPIC_BOARDS=1,2 \
  node scripts/live-facts/prepare.mjs <an empty folder outside this repo>
```

Use a throwaway app. Then, in that folder: `npm install`, `forge lint`, `forge deploy -e development`, and open the app's page in Jira. The answers go to the page and to `forge logs`. Facts 7 and 14, and the neighbours in fact 5, are not in this code.
