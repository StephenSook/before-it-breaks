# Confluence read repairs, 21 December 2026

**NOT PROVEN on your site.** Before It Breaks runs in Jira only.
We checked the generated repairs against [125 recorded GET answers](../../eval/confluence/answers-one-atlas-2026-12-21.json)
from Atlassian sample content on our test site. The set contains 98 successful answers and 27 missing resources.
The same person has the same replacement name and account ID throughout.

## What matched

| Read | Field checks against v1 | Old and repaired functions with equal results in the box |
| --- | ---: | ---: |
| Content by ID, six pages and three blog posts | 45 of 45 pairs | 9 of 9 |
| Space by key | 3 of 3 pairs | 3 of 3 |
| Page by space key and title | 2 of 2 pairs | 2 of 2 |
| Total | 50 of 50 pairs | 14 of 14 |

For each pair we scanned a function that reads all the fields listed below for its query.
We applied the patch and compared the values it returned with the original JSON, including their types.
The 50 pairs cover 399 individual values. Several queries share a v2 answer.

For the second check we ran both versions of small maker functions in the sandbox.
We checked the order and addresses of the requests. A test entry supplied the recorded answers inside the box.
No request went to a site. The functions read a stored body and version, a numeric space ID,
or the first page and the number of matches.

## Fields the repair can supply

The repair builds only the fields the function reads. It can keep the response's `ok` and `status`
and one call to `json()`.

- **Content by ID** keeps `id`, `title`, `status` and `type`. The repair tries the page first.
  Only a 404 triggers a blog post lookup. The successful address gives the type.
  Two 404s leave a failed request. Comments and attachments are outside this repair.
- **No expand** also keeps numeric `space.id` from `spaceId` and the version fields.
- **Version** keeps `version.number`, `version.message` and `version.minorEdit`.
  It uses `version.createdAt` for `version.when` and `version.authorId` for `version.by.accountId`.
- **Body** keeps `body.storage.value`, `body.storage.representation` or `body.view.representation`
  when the query asks for that format. A request for both formats must return the same ID and version twice.
- **Space by key** keeps numeric `id`, `key`, `name`, `type` and `status` from the first matching space.
  An empty result gives a failed request.
- **Page by space key and title** looks up the space ID first. It keeps `size` and `results.length`
  from the number of current pages. For each result it keeps `id`, `title`, `status` and `type` (page).
  It adds the version fields only for `expand=version`. A next page or multiple results stop the repair at run time.

The five recorded queries per content ID used no expand, `body.storage`, `body.view`, `version`
and `body.storage,version`. A separate check combined the two body formats from recordings.
A changed version in a test answer made the combined read fail.

## What stayed in the report

- Two of nine rendered bodies had different `data-colorid` values. The repair refuses any read of `body.view.value`.
- Nine `expand=space` queries and two lists without a title are outside the 50 pairs.
  We checked the four common content fields and `space.id` separately for all nine.
  Both unfiltered lists stayed in the report, including the one with `start=5`.
- All 45 refusal examples kept their report and offered no patch. They include whole answers passed to other code,
  unknown fields, unsupported expansions and pagination. Six more Rust tests check how the scanner follows local names and response uses.

## Repeat the checks

Run these commands from the repository root after installing the dependencies.

```sh
cargo test -p bib-scan --test confluence
npx vitest run packages/sandbox/test/confluence.test.ts app/test/confluence.test.ts ui/test/confluence.test.tsx web/tests/confluence.test.ts
```
