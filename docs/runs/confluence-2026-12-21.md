# Confluence read repairs, 21 December 2026

**NOT PROVEN on your site.** Before It Breaks runs in Jira only.
We used 168 recorded GET answers from Atlassian sample content on our test site.
[Set one](../../eval/confluence/answers-one-atlas-2026-12-21.json) has 98 HTTP 200 and 27 HTTP 404 answers.
[Set two](../../eval/confluence/answers-one-atlas-2026-12-21-set2.json) has 27 HTTP 200 and 16 HTTP 404 answers.
Both sets use consistent replacement names and account IDs, including mentions inside page bodies.
Account email fields are empty.

## What matched

| Read | Fields or failure matched v1 | Old and repaired functions agreed in the sandbox |
| --- | ---: | ---: |
| Content by ID | 57 of 57 | 21 of 21 |
| Space by key | 5 of 5 | 5 of 5 |
| Page by space key and title | 7 of 7 | 7 of 7 |
| Total | 69 of 69 | 33 of 33 |

The 61 successful pairs cover 470 individual values, including their types. The 8 failures match on
`ok` and HTTP status. We also checked that reading their JSON exposed no page or space data.
Several v1 queries share a v2 answer.

The sandbox ran small maker functions before and after each repair. Both checks include all 19 v1 queries
from set two. We checked the request order, addresses and options, including headers. No request left the box.

## What the second set showed

- Archived pages `1671211` and `1671213` returned 200 on both APIs. All 50 values matched over six reads.
  The HR title search also returned archived page `1671211` on both APIs. The recording lacks the intermediate
  `spaces?keys=HR` answer. For that step only, the test supplied space ID `1671183` from the recorded page.
- Trashed pages `2097166` and `2097168` returned 404 on v1 and 200 on v2. The repair returns 404
  with no page data. It accepts only current and archived content. Draft and deleted states have test
  cases based on the [v2 specification](https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json).
  We have no site recordings of those states.
- Unknown key `NOSUCHKEY42` gave 404 for both v1 reads. The v2 space query returned 200 with no matches.
  The repair returns 404 and stops there. A missing title in a known space returned 200 with zero results.
- Both APIs resolved `tk` to `TK`. The lower-case key and lower-case title searches each found page `688183`.
  The repair keeps the supplied case. Separate tests cover personal space keys and query encoding.

## Permissions and errors

The repair adds missing scopes to the maker's manifest. [Page reads](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/)
and [blog post reads](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-blog-post/) need `read:page:confluence`.
[Space lookups](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-space/) need `read:space:confluence`.
A title search needs both. Site admins must approve an upgrade that asks for new permissions.
Without a manifest, the notice names the scopes to add.

A failed v2 request keeps its status and JSON body. A local failure, such as a hidden page, supplies
`{ statusCode: 404 }` for a 404. The tests check the maker's fallback without requiring identical error messages.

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
  from the number of current or archived pages. For each result it keeps `id`, `title`, `status` and `type` (page).
  It adds the version fields only for `expand=version`. A next page or multiple results stop the repair at run time.

The first set's five supported queries per content ID used no expand, `body.storage`, `body.view`, `version`
and `body.storage,version`. A separate check combined the two body formats from recordings.
A changed version or a trashed second answer made the combined read fail.
The second set used no expand, `version` and `body.storage` for each of four page IDs.

## What stayed in the report

- Two of nine rendered bodies had different `data-colorid` values. The repair refuses any read of `body.view.value`.
- Nine `expand=space` queries and two lists without a title are outside the 69 pairs.
  We checked the four common content fields and `space.id` separately for all nine.
  Both unfiltered lists stayed in the report, including the one with `start=5`.
- All 45 refusal examples kept their report and offered no patch. They include whole answers passed to other code,
  unknown fields, unsupported expansions and pagination. Six more Rust tests check how the scanner follows local names and response uses.

## Repeat the checks

Run these commands from the repository root after installing the dependencies.

```sh
cargo test -j 1 -p bib-scan --test confluence
npx vitest run confluence --maxWorkers=1
```
