# What the finder missed

On the held-out files, **11 of 40** unreported lines led to real requests. All **40 of 40** sampled finder calls were real. Helpers and branches can still hide calls in files where the finder reported nothing.

We ran [the study](../docs/numbers/study.json) on 1,393 public JavaScript and TypeScript files asking Jira. The results come from `scripts/study.mjs`, 18 December 2026. The files and labels stay private.

## How we counted

We left out one file after checking for the 12 known cases and their copies. We sorted the remaining files by the hash of their contents. Only the [held-out fifth](holdout.sha256) counts toward the score.

We looked at earlier held-out results while changing the finder. We scored the same held-out fifth more than once. This run repeats the 16 December draw.

The finder read one file at a time. A text search looked for the same nine addresses. A line inside a reported call counts as covered. So does a line with the same address as another reported call in that file. This can hide a second miss. An unresolved address alone does not count as a found call.

We excluded the [original finding cards](labels.sha256) before drawing a random sample from each part. One automated reader labelled the 160 shuffled cards in a single pass. We [froze the labels](recall.sha256) before scoring. This run uses those same cards and labels.

For a separate draw with a different finder, we carried over 52 finding labels unchanged from 16 December. The file hash, line, address and group matched in each case. One automated reader labelled the 108 new cards in a single pass. That separate draw reused 39 of the 80 scored held-out labels, including 19 finder labels and 20 text labels. Nobody checked any label a second time.

A diagnostic script that sends a real request counts. A test that checks a string or calls a mock server does not.

We count each warning separately. A warning can appear on a different line from the address. A file with no findings has no reported calls, warnings or skipped reads.

## Results

| Measure | Development | Held out |
| --- | ---: | ---: |
| Files | 1,114 | 279 |
| Files the finder could not read | 6 | 0 |
| Calls reported | 492 | 136 |
| Warnings in all files | 1,253 | 350 |
| Real calls in the finder sample | 39/40 | 40/40 |
| Text lines | 783 | 275 |
| Unreported lines | 333 | 136 |
| Real requests in the unreported sample | 18/40 | 11/40 |
| Sampled misses with a warning on the text line | 0 | 0 |
| Sampled misses in files with no findings | 9 | 6 |
| Forge calls repaired | 128 | 27 |
| Forge calls refused | 51 | 12 |
| SAME | 6 | 2 |
| DIFFERENT | 1 | None |
| NOT PROVEN | 26 | 2 |
| Box refused | 9 | 3 |
| Box did not run | 86 | 20 |

The finder reported 628 calls across both parts. Text search found 1,058 lines, including 469 without a match. Of the 136 unmatched held-out lines, 124 were eligible for the draw.

On the held-out draw, 27.5% of unmatched lines led to real requests (95% Wilson interval 16.1% to 42.8%). The share of real requests among reported calls was 100% (91.2% to 100%). Neither measure tells us how many calls the text search also missed. In development, one reported call used a different search address.

## Addresses to check by hand

The scan also lists a retiring address it cannot trace to a request, at its line, for a check by hand. This includes an address a client writes without its leading slash, such as `'rest/api/3/search'`. We scored two frozen draws with that engine on 21 December 2026. The [counts](../docs/numbers/untraced-recall.json) name the commit.

The study draw is the one above. The second draw is fresh: it skipped every line drawn before. One automated reader labelled its 160 cards in one pass, reading only the cards, and we [froze the labels](recall-fresh.sha256) before scoring.

| Measure | Study draw | Fresh draw |
| --- | ---: | ---: |
| Held-out real misses listed at their line | 11/11 | 12/12 |
| Development real misses listed at their line | 17/18 | 21/22 |
| Held-out lines that are not requests, listed | 4/29 | 1/28 |

Across both draws the scan listed 23 of 23 held-out real misses at their line (95% Wilson interval 85.7% to 100%). Before the change for addresses without a slash, it listed 9 of 11 and 10 of 12.

The two development misses not listed are a file the finder cannot parse, which the scan lists as skipped with the line where the code breaks, and a line in a file whose code is commented out, which the reader labelled real from the card alone.

On the held-out files the scan listed 108 addresses in 56 of 279 files. The lines listed that are not requests were addresses used for a different operation or written in documentation text. The study draw's cards and labels existed before the text check was written. The fresh cards did not.

## Repairs and checks

The engine repaired 155 of 218 Forge calls and refused 63. In a draw of 20 refusals, the reader agreed with 16 and disputed 4. We carried over all 20 refusal labels unchanged from 16 December. One refusal card still showed the old X5 explanation when the reader labelled it.

The box compared the original code with the repair on mock Jira at 0, 7, 123 and 1,234 items. It gave 8 SAME, 1 DIFFERENT and 28 NOT PROVEN results. It refused 12 checks and could not run 106. Those calls need inputs from the maker.

All 8 SAME results matched the baseline file, call ID and patch hash. No new repair earned SAME. The box still found one difference in development.

Some repairs restart at the first page on each trip through a loop. Even when the answers match, the box cannot prove that larger lists will stay within the request limit. These repairs cannot earn SAME.

We did not run whole apps or check these results on real Jira.
