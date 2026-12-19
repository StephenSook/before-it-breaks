# Runs on Atlassian

On 14 December 2026, `forge eligibility -e development` checked development version 4.0.0.
The result below applies to that build. Eligibility for the current production build is unchecked.

```
The version of your app [4.0.0] that's deployed to [development] is not eligible for the Runs on Atlassian program.
 - App is egressing data
```

Forge gave one reason. The app connects to outside addresses.
It reads public code from GitHub and notices from Atlassian's developer site. It can also open a pull request.
[Permissions](permissions.md) lists the addresses and their uses.
