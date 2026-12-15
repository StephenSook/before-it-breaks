# The listed copy

Before It Breaks exists as two Forge apps with the same code.

| Copy | How you get it | App id |
|---|---|---|
| Shared copy | The install link on the [front page](../README.md) | `19d68ee0-6bcf-4267-b66d-f8e806285716` |
| Listed copy | The Atlassian Marketplace | `097fb0b2-e261-4693-84cb-e2b9e42965f2` |

## Why there are two

Once an app is submitted for listing on the Marketplace, Atlassian no longer lets it be shared by an install link ([Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/)). So the listed copy is a second app, and the install link keeps working.

## The same code

Both copies come from the same commit. `node scripts/deploy.mjs --env production --as listing` builds the app once, copies it, changes only the app id line of the manifest in the copy, checks that nothing else changed, deploys the copy and removes it. The manifest in git always keeps the shared copy's id. Add `--dry-run` to see the copy and the commands without deploying.

What differs:

- The app id. Each copy has its own install and its own storage, so scans and results in one copy do not show in the other.
- The key that signs receipts. The shared copy signs with key `bib1` and the listed copy with `bib2`. The public checker takes a receipt when the public half of its key is in [web/keys.json](../web/keys.json).

## Which copy you have

1. In Jira, open **Apps**, then **Before It Breaks**.
2. Read the address in your browser. It has `/jira/apps/` and then the app id.
3. Compare the id with the table above.

The tools for coding agents also have the app id in their address: `https://mcp.atlassian.com/forge/<app id>`.
