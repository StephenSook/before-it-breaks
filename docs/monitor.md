# The daily monitor

[monitor.yml](../.github/workflows/monitor.yml) is scheduled daily for 13:17 UTC. GitHub can start it later. It needs no secret and no login. Each check is its own step. Each step looks for the page's own words, not only for an answer. All steps run, even after one fails, so one run shows everything that broke.

| Step | Passes when |
|---|---|
| Home page | `https://beforeitbreaks.vercel.app/` answers 200 with its title and heading |
| Privacy and Terms | `/privacy` and `/terms` answer 200 with their own titles and headings |
| Receipt checker | `/r` answers. The live `keys.json` holds dev1, bib1 and bib2, the same keys as `web/keys.json`. The live `check.wasm` reads a real receipt as SAME ANSWER with 4,641 three times, and a copy with one number changed as CHANGED AFTER SIGNING. The workflow uses a stored receipt from 14 December. The site and README link to a different receipt in [backlog-brief, pull request 3](https://github.com/StephenSook/backlog-brief/pull/3) |
| Old Jira call | `GET /rest/agile/1.0/board/{boardId}/backlog` on Atlassian's public ecosystem site answers 401 and asks for a login, so the call is still there. Or it answers 410, so the call is gone, which we expect after 30 January 2027. A call that never was answers 404. Every answer but 401 and 410 fails |
| Install link | The install link in the README names the app id in `app/manifest.yml`, and Atlassian's page answers. Going further needs a login, so this step can't tell a working link from a broken one |
| README | The repository page answers 200 without a login and shows the README's first line |
| Demo film | Skipped while `FILM_URL` in the workflow is empty. Once the film is public, set `FILM_URL` and `FILM_TITLE`. A YouTube film must answer YouTube's public check with that title |

After 15 February 2027 the job passes at once and checks nothing.

## Run it by hand

1. Open **Actions**, then **monitor**, then **Run workflow**. Leave `wrong_url` empty. The run should pass.
2. Run it again with `wrong_url` set to `https://beforeitbreaks.vercel.app/nothing-here`. That address answers 404, so the home page step fails, and so does the run. The other steps still run.

From a terminal:

```
gh workflow run monitor.yml
gh workflow run monitor.yml -f wrong_url=https://beforeitbreaks.vercel.app/nothing-here
```
