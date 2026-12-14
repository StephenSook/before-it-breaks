# Runs on Atlassian

Read with `forge eligibility -e development` on 14 December 2026, for version 2.0.0 of the app:

```
The version of your app [2.0.0] that's deployed to [development] is not eligible for the Runs on Atlassian program.
 - App is egressing data
```

That is expected. The app reads public code from GitHub and public notices from Atlassian's own developer site, and it can open a pull request. Each of those is an outside address, and one is enough to lose the badge. `docs/permissions.md` lists all four addresses and what uses them.

The checker gives no other reason.
