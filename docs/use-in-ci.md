# Check your own pull requests

This finds the calls that Atlassian retires in your code, on your computer or in your own checks. Your code goes nowhere. You need Git and [Rust](https://rustup.rs).

```
git clone --depth 1 https://github.com/StephenSook/before-it-breaks
cd before-it-breaks
cargo install --locked --path crates/bib-cli
cd ../your-app
bib scan src --sarif bib.sarif
```

The install builds the finder from its Rust source on your computer.

| Exit code | Meaning |
|---|---|
| 0 | No stopped calls, no calls stopping within 60 days and no untraced addresses |
| 1 | A call has stopped or stops within 60 days, or the scan found an untraced address |
| 2 | Something could not be checked, so the run does not count |

Check every untraced address by hand. Each appears as a SARIF note and triggers exit 1 even when the retiring call count is zero. An incomplete scan still takes precedence and exits 2.

Each retiring call lists the file, its last day and the new call. `bib.sarif` adds Atlassian's link. GitHub shows it on your lines through [upload-sarif](https://docs.github.com/en/code-security/code-scanning/integrating-with-code-scanning/uploading-a-sarif-file-to-github).

One run reads up to 400 files of JavaScript or TypeScript, 1 MB together.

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

For individual paths and reasons, `bib scan <folder>` prints JSON. `readPaths` names successful reads. Each entry in `skipped` has a `path`, `kind` and `why`. The command writes the report even when a file failed or was cut short and returns 2 in that case. A complete JSON scan returns 1 if it has any untraced address and 0 otherwise.
