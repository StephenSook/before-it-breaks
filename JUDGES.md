# Before It Breaks in three minutes

To watch it first: [the film](https://www.youtube.com/watch?v=fh0U7GPrH00) shows every step on a real Jira site.

You need a Jira Cloud site where you are an admin. A free site works. For the Rovo agent, use a site with Rovo, such as Atlassian's free developer site.

## 1. Install (one minute)

1. Open the [install link][install] and pick your site.
2. In Jira, open **Apps**, then **Before It Breaks**.

## 2. See a check on your own Jira

1. Press **Show me on a sample app**. If your site has no board with enough work, the app offers practice items first. They are made only after you press, and one press takes them away.
2. Press the red button on each screen. The app finds the retiring calls in an open source sample app, then runs its old code, an address-only change and the repair on your Jira, as you, beside its own one-by-one count.
3. You see **SAME ANSWER** for the repair and **NO TOTAL** for the address-only change.
4. Press **Test it: hide one item**. The check hides one item from the repair on purpose and says **CAUGHT**.

## 3. Check a fix someone already wrote

1. Go back to the first screen and choose **Check a fix**.
2. Paste `https://github.com/StephenSook/backlog-brief/pull/4`. This fix only changes the address. You get **DIFFERENT ANSWER: Do not ship this change.**
3. Paste `https://github.com/StephenSook/backlog-brief/pull/5`. This is the real repair. You get **SAME ANSWER**.

## 4. Keep the proof and hand it off

1. On a SAME ANSWER result, press **Receipt**. Scan the square with a phone, or press **Open the checker page**. No account is needed.
2. Choose **Make a Jira work item**. Nothing is written until you press it. Open the work item: the counts, the receipt and the steps are in it, and the **Before It Breaks** panel shows the check.

## 5. Ask an agent (optional)

- **Rovo:** on that work item open **Agents**, choose **Before It Breaks** and ask "What breaks next in my app?" or "Check the sample app on my Jira".
- **An MCP client:** the steps are in the [README](README.md#connect-an-mcp-client). Writes wait for a person to approve them in Jira.

## No Jira at hand

[beforeitbreaks.vercel.app](https://beforeitbreaks.vercel.app) runs the same finder in your browser. Paste a file and see the repair. Your code stays on your computer.

## What to expect

- Every word on the result comes from code, not from an AI model.
- When something could not be tested, the result is **NOT PROVEN** and the page says why.
- What is proven, what is open and where the proof is: [docs/gates.md](docs/gates.md).

[install]: https://developer.atlassian.com/console/install/19d68ee0-6bcf-4267-b66d-f8e806285716?signature=AYABeFWu27trk1jAjWLe3VAuCecAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBGUxBh2iUIFaVfiZ%2Bd%2FJA3AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJON3LTXVCWsxdiTvQIBEIA7dznQPchuK18QqzsZngdW5VQCY53XoERYJmRtBraibplEGmKYbBPQp%2B1%2FF5UMmDWOzVyNommncJYR4OUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFVfKGaI9M2Xl2xuKheZgElAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMEyI%2FI0ox3qroeDPSAgEQgDscbTXPHRxei%2B7Na57iW5JBoKJpFgCIf90xf7Y0XPsiHTvUr%2BJcSLABWhHe8c8CgIVMhonOq2MaYmT4ywAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARDhRKGuaAzpSAx59rg%2BLWkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy4iRBu3Uxast%2BNqjECARCAO0Pzhc25eTTCIB9tghyzqm3rz6mCc%2FzDdyop0fAgD3OYxFxHLkhej1YGB9ouCo%2BhS2nrLDZzAakxGmrAAgAAAAAMAAAQAAAAAAAAAAAAAAAAAGpRFQTkjGY7FEgsGDdD4oD%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKw648qN43gIjN0Djr1s62KtA4NSZUrqyM8d3ArAjUBHwrBrk3qUqA%2Fca%2FRWDU1rJGtXNfosW3gDI4TlJkHbDS%2FNA0%3D&product=jira
