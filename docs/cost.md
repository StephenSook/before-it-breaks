# What it costs

Before It Breaks is free for you. All its users share two allowances: Jira points in an hour, and what Forge runs and stores for us in a month.

<!-- made by scripts/cost.mjs -->
| One of these | Jira points | Requests | Function time | Storage read | Storage written | Free in a month |
| --- | --- | --- | --- | --- | --- | --- |
| A check of our sample, 4,641 items | 4,964 | 14 | 11.8 to 15.1 s | 177 KB | 20 KB | 560, then storage reads |
| A scan of our sample | 0 | 0 | under 0.1 s on our PC | 3 KB | 4 KB | 24,000, then storage writes |
| A scan and a check of your own code, 158 files, 293 KB | 4,964 | 14 | the same, and 0.7 s on our PC | 595 KB | 71 KB | 170, then storage reads |
| A daily read with no news | 0 | 19, none to Jira | 2.8 s on our PC | 155 KB | 1 KB | 640, then storage reads |
| An agent asks what breaks next | 0 | 0 | under 0.1 s on our PC | 12 KB | 0 | 8,400, then storage reads |

So all sites together can run 13 of these checks in an hour, and one person 7. The daily read alone stays free for 21 sites.
<!-- end of what scripts/cost.mjs makes -->

## Where the numbers come from

- **MEASURED:** requests and storage, by `node scripts/cost.mjs` with a pretend Jira. The time of a check: [five checks on a real Jira](runs/README.md). Times on our PC are not Forge's.
- **ESTIMATE:** points. Jira prints none. We use Atlassian's price: 1 for a call, 1 for each item, 2 for a person.
- **SOURCED**, 14 December 2026: [free each month](https://developer.atlassian.com/platform/forge/forge-platform-pricing/) are 200,000 GB-seconds, 0.1 GB of storage reads and 0.1 GB of writes. All sites share [65,000 points an hour](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/).

## When one is used up

- **Points:** Jira answers 429. A check then ends as NOT PROVEN. Our own limits come first: 35,000 points for one person and 50,000 for one site.
- **The free month:** Atlassian [bills us](https://developer.atlassian.com/platform/forge/developer-space/billing-for-developer-spaces/), not you. If we did not pay, it would block the app, and Jira would show an error.
- **[Storage in one minute](https://developer.atlassian.com/platform/forge/limits-kvs-ce/):** the page says that it could not finish, and shows no result.
