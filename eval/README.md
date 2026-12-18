# What the finder missed

On the held-out files, **13 of 40** unreported lines led to real requests. All **40 of 40** sampled finder calls were real. Helpers and branches can still hide calls, even in files where the finder reported nothing.

We ran [the study](../docs/numbers/study.json) on 1,393 public JavaScript and TypeScript files asking Jira. The results come from `scripts/study.mjs`, 18 December 2026. The files and labels stay private.

## How we counted

We left out one file after checking for the 12 known cases and their copies. We sorted the remaining files by the hash of their contents. Only the [held-out fifth](holdout.sha256) counts toward the score.

We used the development files and looked at earlier held-out results while changing the finder. We scored the same held-out fifth twice with different draws. This run repeats the second draw.

The finder read one file at a time. A text search looked for the same nine addresses. A line inside a reported call counts as covered. So does a line with the same address as another reported call in that file. This can hide a second miss. An unresolved address alone does not count as a found call.

We excluded the [original finding cards](labels.sha256) and drew again with the same seed. The eligible lines changed, so the samples differ. We shuffled 160 cards and [froze the labels](recall-2.sha256) before scoring.

One automated reader labelled the 108 new cards in a single pass a few minutes after the draw. We carried over 52 labels unchanged from the [earlier study](recall.sha256). The file hash, line, address and group matched in each case. We reused 39 of the 80 scored held-out labels, including 19 finder labels and 20 text labels. Nobody checked any label a second time.

A diagnostic script that sends a real request counts. A test that checks a string or calls a mock server does not.

We count each warning separately. The finder warns when it cannot read an address or follow a function. If a helper also serves as a callback, the finder can warn at both the request and a call to the helper. It may warn on the request line when the text search matched an argument on another line. A file with no findings has no reported calls, warnings or skipped reads.

## Results

| Measure | Development | Held out |
| --- | ---: | ---: |
| Files | 1,114 | 279 |
| Files the finder could not read | 6 | 0 |
| Calls reported | 505 | 138 |
| Warnings in all files | 1,801 | 410 |
| Real calls in the finder sample | 40/40 | 40/40 |
| Text lines | 783 | 275 |
| Unreported lines | 320 | 134 |
| Real requests in the unreported sample | 16/40 | 13/40 |
| Sampled misses with a warning on the text line | 3 | 2 |
| Sampled misses in files with no findings | 5 | 4 |
| Forge calls repaired | 128 | 27 |
| Forge calls refused | 51 | 12 |
| SAME | 6 | 2 |
| DIFFERENT | 1 | None |
| NOT PROVEN | 26 | 2 |
| Box refused | 9 | 3 |
| Box did not run | 86 | 20 |

The finder reported 643 calls across both parts. Text search found 1,058 lines, including 454 without a match. Of the 134 unmatched held-out lines, 122 were eligible for the fresh draw.

On the held-out draw, 32.5% of unmatched lines led to real requests (95% Wilson interval 20.1% to 48%). The share of real requests among reported calls was 100% (91.2% to 100%). Neither measure tells us how many calls the text search also missed.

## Repairs and checks

The engine repaired 155 of 218 Forge calls and refused 63. In a draw of 20 refusals, the reader agreed with 16 and disputed 4. We carried over all 20 refusal labels unchanged from 16 December. One refusal card still showed the old X5 explanation when the reader labelled it.

The box compared the original code with the repair on mock Jira at 0, 7, 123 and 1,234 items. It gave 8 SAME, 1 DIFFERENT and 28 NOT PROVEN results. It refused 12 checks and could not run 106. Those calls need inputs from the maker.

All 8 SAME results matched the baseline file, call ID and patch hash. No new repair earned SAME. The box still found one difference in development.

Some repairs restart at the first page on each trip through a loop. Even when the answers match, the box cannot prove that larger lists will stay within the request limit. These repairs cannot earn SAME.

We did not run whole apps or check these results on real Jira.
