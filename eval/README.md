# How good is it, on code we did not write

We measured the finder, the repair and the box on 1,393 public JavaScript and TypeScript files asking Jira. The files stay private; only counts are here. Each number and method: [docs/numbers/study.json](../docs/numbers/study.json), from `scripts/study.mjs`, 15 December 2026.

## How

- The 12 known cases behind our tests, and their copies, were left out: 1 file.
- The finder read each file alone; a text search sought the same nine addresses.
- 40 finder calls and 40 text lines the finder did not report were drawn at random. One reader, an AI coding agent, labelled each; for 2 of the 80 it saw the side. The labels were frozen by hash first: [labels.sha256](labels.sha256).
- Each runnable repair ran on a pretend Jira: old code on old answers, repair on new answers, at 0, 7, 123 and 1,234 items. A differential test on a pretend Jira, not real Jira.

## Numbers

- Finder: 626 calls. 40 of 40 drawn were real (95% interval 91 to 100%).
- Text search: 1,058 lines, 471 not reported. 17 of 40 drawn were real calls the finder missed (interval 29 to 58%), passed through a helper or picked in an if or a switch. The rest were tests, comments, help text or writes.
- Repairs: 138 made, 80 refused. Of 20 refusals read, 14 were right; 6 page reads deserved a repair.
- Box: 8 SAME, 1 DIFFERENT, 27 NOT PROVEN, 11 refused by the box, 91 not run (they need inputs only the maker knows). The DIFFERENT one asks for more items in one page than the old search gives; the repair does not keep the old search's smaller page.

## Not shown

- Whole apps: each file was read alone.
- Real Jira.
- A second reader.
