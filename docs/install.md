# Install

Before It Breaks is free and works on every plan of Jira Cloud, also the free one.

You must be a Jira site admin to install. No site? [Make a free one](https://www.atlassian.com/try/cloud/signup?bundle=jira-software&edition=free&skipBundles=true).

1. Open the [install link](https://developer.atlassian.com/console/install/19d68ee0-6bcf-4267-b66d-f8e806285716?signature=AYABeFWu27trk1jAjWLe3VAuCecAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBGUxBh2iUIFaVfiZ%2Bd%2FJA3AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJON3LTXVCWsxdiTvQIBEIA7dznQPchuK18QqzsZngdW5VQCY53XoERYJmRtBraibplEGmKYbBPQp%2B1%2FF5UMmDWOzVyNommncJYR4OUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFVfKGaI9M2Xl2xuKheZgElAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMEyI%2FI0ox3qroeDPSAgEQgDscbTXPHRxei%2B7Na57iW5JBoKJpFgCIf90xf7Y0XPsiHTvUr%2BJcSLABWhHe8c8CgIVMhonOq2MaYmT4ywAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARDhRKGuaAzpSAx59rg%2BLWkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy4iRBu3Uxast%2BNqjECARCAO0Pzhc25eTTCIB9tghyzqm3rz6mCc%2FzDdyop0fAgD3OYxFxHLkhej1YGB9ouCo%2BhS2nrLDZzAakxGmrAAgAAAAAMAAAQAAAAAAAAAAAAAAAAAGpRFQTkjGY7FEgsGDdD4oD%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKw648qN43gIjN0Djr1s62KtA4NSZUrqyM8d3ArAjUBHwrBrk3qUqA%2Fca%2FRWDU1rJGtXNfosW3gDI4TlJkHbDS%2FNA0%3D&product=jira). It is also on the [front page](../README.md).
2. Choose your Jira site.
3. Read the list of permissions and press **Get app**. What each one is for: [permissions.md](permissions.md).
4. In Jira open **Apps**, then **Before It Breaks**.
5. The first person who uses it presses **Allow access**. Each person does that once, because the app reads Jira as that person.

## What it does to your Jira

You can add practice items or remove unchanged practice items. The app shows you the exact text before you approve creating a work item. After a fresh check, you can confirm moving the item to **Done**. See [Jira permissions](permissions.md#jira) for details.

## How much it asks of Jira

All sites that use Before It Breaks share one hourly allowance that Atlassian sets. One check of a list with 4,641 items uses about 4,950 points of it. So one person can run about seven checks of that size in an hour. The page shows the estimate first and says when you can go on. Every number, and what happens when an allowance is used up: [cost.md](cost.md). The 4,950 is the estimate from a real run. cost.md counts 4,964 for the same check on our pretend Jira.

## For an AI tool outside Jira

A site admin turns this on once: [Atlassian Administration](https://admin.atlassian.com), **Apps**, **Sites**, your site, **Connected apps**, **Before It Breaks**, **Expose tools to MCP-compatible apps**. Then follow [skills/before-it-breaks](../skills/before-it-breaks/SKILL.md).

## Remove it

**Atlassian Administration**, your site, **Connected apps**, **Before It Breaks**, **Uninstall**. Remove practice items on our page first. Work items and pull requests that you made stay, because they are yours.
