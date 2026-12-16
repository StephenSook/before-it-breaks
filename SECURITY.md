# Security

## Report a problem

Please report a security problem in private, never in a public issue: open **Security**, then **Report a vulnerability** on this repository's GitHub page. Only the maintainer can read it there.

Say what you found, how to see it again, and what it could reach. We answer within 7 days and tell you what we will change. Please wait for the fix before you tell others.

## What counts

- The Jira app in `app/`, including the sealed box that runs a maker's code.
- The receipt page at beforeitbreaks.vercel.app and the receipt format.
- The GitHub App that opens pull requests after a person approves one.

## How the app protects data

- It reads Jira as the person who uses it, so it sees only what that person can see.
- A maker's code runs in a sealed box. The box can only read from Jira, can not reach the network on its own, and has fixed limits on time, memory and size.
- Nothing is written to Jira or GitHub until a person approves the exact text.
- Keys live in Forge's encrypted variables. Receipts hold only salted hashes.

Details: [docs/permissions.md](docs/permissions.md).

## Receipt key fingerprints

Save [the site's public keys](https://beforeitbreaks.vercel.app/keys.json) as `keys.json`, run `node scripts/key-fingerprints.mjs keys.json`, and compare the fingerprint for your receipt's key ID with this table.

| Key ID | SHA-256 of the decoded public key |
| --- | --- |
| `dev1` | `ed4bcc3f8b150932324f233a19dc28d21bcd41e0db2e8227fc9dcf7cf13fec22` |
| `bib1` | `bd785bd7372ec8ef64544967d2bd3bfc91d93e66e57d42fcb59f53c7dab47743` |
| `bib2` | `322a31b82836ffe8feb11127e2cda796acc6c149558c805528dd182ba052a7ca` |
