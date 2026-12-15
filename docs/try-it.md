# Try it

## Without an account, 1 minute

1. Open [beforeitbreaks.vercel.app](https://beforeitbreaks.vercel.app). Choose an example, or paste a file of your own.
2. The page names each call that Atlassian retires, with its day. Where we have a repair, it shows the change. Your code stays in your browser.
3. Open the receipt link in [this pull request](https://github.com/StephenSook/backlog-brief/pull/1). The page checks the signature on your device. Press **Change one number** to see a forged receipt fail.

## In your own Jira, 3 minutes

You need a Jira Cloud site where you may install apps. The app reads Jira as you, so it sees only what you see.

1. Install the app with the link on the front page. The install page lists every permission. The reason for each one is in [permissions.md](permissions.md).
2. In Jira open **Apps**, then **Before It Breaks**.
3. Press **Show me on a sample app**. The first time, Jira asks you to allow access. Press **Allow access**.
4. The page finds an old call in a small app of ours, writes the repair, and asks your own Jira three times: with the old code, with only the address changed, and with the repaired code. Beside them stands our own count.
5. Read the one big line: **SAME ANSWER**, **DIFFERENT ANSWER** or **NOT PROVEN**.
6. Press **Test it: hide one item**. We take one item out on purpose. The check has to notice.

**Is your Jira empty?** The page offers to add 60 practice items to a space that you choose. One press removes them again.

## With your own app

Type the address of a public GitHub or Bitbucket repository, or pick a folder. A folder goes to our app inside Atlassian and is deleted within 3 days. A file that may hold a key stays on your computer, unless you tick it.

To find the same calls in your own pull requests, without Jira: [use-in-ci.md](use-in-ci.md).

## With a colleague

- **Make a Jira work item** puts the repair, the day and the receipt in front of the person who does the work. You see the exact text first. You approve it once.
- Paste a receipt link in a Jira comment. It becomes a card that checks itself.
- In Rovo, choose the agent **Before It Breaks** and ask **What breaks next in my app?** A basic question uses 10 Rovo credits of your site.
