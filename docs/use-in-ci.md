# Check your own pull requests

This finds the calls that Atlassian retires in your code, on your computer or in your own checks. Your code goes nowhere. You need Git and [Rust](https://rustup.rs).

```
git clone --depth 1 https://github.com/StephenSook/before-it-breaks
cd before-it-breaks
cargo install --locked --path crates/bib-cli
cd ../your-app
bib scan src
bib scan - < request.json
bib scan src --sarif bib.sarif
```

In PowerShell, replace `bib scan - < request.json` with this command.

```powershell
Get-Content -Raw -Encoding utf8 .\request.json | bib scan -
```

Choose one of the three scan commands. `bib scan src` prints the folder report as JSON.
`bib scan -` reads a JSON object with `files` (each with `path` and `text`) and `catalogue` (the contents of `packages/catalogue/data/core.json`). It prints the same report format.
`bib scan src --sarif bib.sarif` prints a summary and writes a SARIF file.
[Upload SARIF](https://docs.github.com/en/code-security/code-scanning/integrating-with-code-scanning/uploading-a-sarif-file-to-github) to show the results on GitHub.

| Command | Default exit codes |
|---|---|
| `bib scan src` | 0 for a complete folder scan, 2 for an incomplete scan or folder error. |
| `bib scan -` | 0 for a valid request, 1 for a bad request. Read `skipped` in the JSON report to check completeness. |
| `bib scan src --sarif bib.sarif` | 0 by default, 1 if a call has stopped or stops within 60 days, 2 if the scan could not finish. |

Append `--strict` to any form, for example `bib scan src --sarif bib.sarif --strict`.
This changes a successful exit to 1 if the report includes any untraced address.
Incomplete folder scans still return 2. The JSON commands never fail just because a call stops.
One run reads up to 400 JavaScript or TypeScript files, 1 MB together.

## Untraced addresses

The `untraced` SARIF rule adds a `note` result with the file and line for each displayed address the finder could not trace to a request.
The note links here through `helpUri`. Check the line by hand even if the retiring call count is zero.
These notes never offer a repair or proof. They affect the exit code only with `--strict`.

The JSON report lists up to 50 rows per file and 500 per scan in `untraced`.
`untracedMore` counts omitted rows by catalogue ID. The ID links to one entry for the path.
When several methods share a path, check which one the code uses before choosing a replacement.

The text check looks inside individual strings and templates in non-test code.
It accepts a path after a host or gateway prefix, including `/internal/archive/rest/api/3/search`.
A template hole can stand for a path segment. A following hole or concatenation can add a query, so
`` `/rest/api/3/search${qs}` `` and `'/rest/api/3/search' + '?jql=' + q` still count.
A following literal that starts with a slash continues the path, so `host + '/rest/api/3/search' + '/jql'` does not count.
Comments, withdrawn entries, Bitbucket paths and replacements are excluded.
An address without a reported call or warning remains visible even when a client or method looks familiar.
Text alone cannot tell which host or method the code uses.
The text check cannot join pieces such as `'/rest/api/3/' + 'search'`, decode URL-encoded spellings or match upper-case variants.
The request finder can still resolve some constructed paths.

## Check that every file has a result

From the repository root, after `npm ci` and `npm run build`, run the following command with the folder you want to check.

```sh
node scripts/file-accounting.mjs sample
```

The script lists every file, including files in dot folders, and compares that list with the app's folder filters and the built scanner's report. The app uses 200,000 bytes per file and 1,000,000 bytes in total. The native reader uses 204,800 and 1,048,576 bytes.

| Group | What it means |
|---|---|
| parsed | The scanner read the file, even if it found no calls. This includes manifests read for permissions. |
| skipped | The reader left the file out on purpose, for example a link, a dependency in `node_modules` or a file outside the supported types. |
| failed | The reader could not read the text or parse the code. A syntax error names the line. |
| cut-short | The file crossed the 200 KB limit, the whole scan reached its file or byte limit, or the code nested too deeply. |

Exit 1 means paths or counts disagree. The script lists missing, duplicate, unexpected and unexplained paths. Exit 0 means every file has one result. A file can still have failed or been cut short. Use the SARIF command above to decide whether a pull request passes.

For individual paths and reasons, `bib scan <folder>` prints JSON. `readPaths` names successful reads. Each entry in `skipped` has a `path`, `kind` and `why`. The command writes the report even when a file failed or was cut short and returns 2 in that case.
