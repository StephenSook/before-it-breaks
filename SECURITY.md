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
