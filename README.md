# Before It Breaks

Your app can look fine and still tell your customers the wrong number.

When Atlassian retires a call that your Jira app uses, the new call often looks the same but leaves something out. Change the address, Jira answers "200 OK", and your app can be quietly wrong.

Before It Breaks is a Jira app for people who make Jira apps. It finds those calls in your code and writes the repair. Then it asks your own Jira the same question with the old code and the repaired code, and shows you whether the answers match.

**Being built now.** What works is listed here only after a test proves it.

## Build and test

You need Node 22.12 or newer and Rust (the version in `rust-toolchain.toml` installs itself).

```
npm ci
node scripts/gate.mjs light
```

## License

Apache-2.0
