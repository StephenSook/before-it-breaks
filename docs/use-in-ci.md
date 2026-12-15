# Check your own pull requests

This finds the calls that Atlassian retires in your code, on your computer or in your own checks. Your code goes nowhere. You need Git and [Rust](https://rustup.rs).

```
git clone --depth 1 https://github.com/StephenSook/before-it-breaks
cd before-it-breaks
cargo install --locked --path crates/bib-cli
cd ../your-app
bib scan src --sarif bib.sarif
```

The install took 92 seconds on our PC, with Rust's packages already downloaded.

| Exit code | Meaning |
|---|---|
| 0 | Nothing stops within 60 days |
| 1 | A call has stopped, or stops within 60 days |
| 2 | Something could not be checked, so the run does not count |

Each line names the file, the call, its last day and the new call. `bib.sarif` adds Atlassian's link. GitHub shows it on your lines through [upload-sarif](https://docs.github.com/en/code-security/code-scanning/integrating-with-code-scanning/uploading-a-sarif-file-to-github).

One run reads up to 400 files of JavaScript or TypeScript, 1 MB together.
