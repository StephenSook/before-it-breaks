# Try it

## Without an account, 1 minute

1. Open [beforeitbreaks.vercel.app](https://beforeitbreaks.vercel.app). It shows a real check, recorded on a Jira site, and checks its signature in your browser. Press **Change one number** to see that check fail. Then press **Show me on a sample app**, or paste a file of your own.
2. The page names each call that Atlassian retires, with its day. Where we have a repair, it shows the change. Your code stays in your browser.
3. Open the receipt link in [this pull request](https://github.com/StephenSook/backlog-brief/pull/3). The page checks the signature on your device. Press **Change one number** to see a forged receipt fail.

## In your own Jira, 3 minutes

You must be a Jira site admin to install. No site? [Make a free one](https://www.atlassian.com/try/cloud/signup?bundle=jira-software&edition=free&skipBundles=true). The app reads Jira as you, so it sees only what you see.

1. Press **Install on your Jira** on the front page. The install page lists every permission. The reason for each one is in [permissions.md](permissions.md).
2. In Jira open **Apps**, then **Before It Breaks**.
3. Press **Show me on a sample app**. If Jira asks you to allow access, press **Allow access**.
4. Compare the three answers with our count.
5. Read the result. Look for **SAME ANSWER**, **DIFFERENT ANSWER** or **NOT PROVEN**.
6. On **SAME ANSWER**, press **Test it: hide one item** to let the app pick.
7. Click a square under **Repaired** to pick the item yourself. Press **Put it back**.
8. Press **Play the proof** to watch the tests and see the receipt.

**Is your Jira empty?** The page offers to add 60 practice items to a space that you choose. One press removes them again.
Or press **See a recorded check**. It opens a real check that our app made on another Jira site, as its signed receipt.
Use a Scrum space with a backlog where you can add and delete work items. If you cannot delete them, ask your Jira admin for that permission.

When the sample reaches 20 open pull requests, the app can close its own requests over 24 hours old to make room for yours.

## With your own app

Type the address of a public GitHub or Bitbucket repository, or pick a folder. A folder goes to our app inside Atlassian and is deleted within 3 days. A file that may hold a key stays on your computer, unless you tick it.

The app can repair selected Confluence reads. We tested the repair patterns on [recorded answers from our test site](runs/confluence-2026-12-21.md). The app runs only in Jira, so the result on your Confluence site stays **NOT PROVEN**.

### Check a fix

1. Choose **Check a fix**.
2. Paste the link in **Public GitHub pull request**.
3. Press **Check**.
4. Pick the retiring call.
5. Press **Check this fix**.
6. Press **Ask my Jira**.

The app compares the same file and function at both commits.
A missing function or a helper the app cannot run gives **NOT PROVEN**.
The receipt identifies the repository, the pull request and the checked commit.

You can also [check pull requests without Jira](use-in-ci.md).

### Check all repositories

1. Choose **Check all repositories**.
2. Enter a name in **GitHub user or organization**.
3. Press **Find calls**.
4. Read the call counts and dates. Press **Check this one** to open a repository.

The app checks up to 30 public repositories, latest pushes first. It skips forks and archived repositories.

## Ask the agent about a work item

1. Ask a Jira admin to install or upgrade **Before It Breaks** and approve the new permission.
2. Open the work item. Open **Agents** and choose **Before It Breaks**. Ask it to check this work item's receipt.
3. Read the reply. The agent checks the work item's signed receipt with your Jira access. It gives the signed result, counts, dates, receipt link and next step. It runs no new check.

In Rovo chat you can also pick **Before It Breaks Receipts** and send a work item key. That agent runs on our own server and gives the same answer. On our test sites Jira offered it in chat only, not for assigning work.

A **SAME ANSWER** receipt alone cannot close the item through the app. If the check covered one call, run it on your actual code. If the check used a person's access instead of the app's, test the repair with the app's own access.

To close through Before It Breaks, open the work item first. Run a fresh live check of the same repair on your code with the same inputs. Only a **SAME ANSWER** without either limit qualifies. Enter the commit you shipped and select **Check the commit**. Review the result before you select **Close this item**.

For **DIFFERENT ANSWER** or **NOT PROVEN**, check the fix again.
If the receipt is missing or fails verification, the agent asks you to run the check. It never edits your code. If it cannot find or open the work item, it says so and names the key it tried.

## Close only with a SAME receipt

The rule applies to every item that uses this transition. Use it for work items about retiring calls.

1. As a Jira admin, open the workflow editor.
2. Select the transition to **Done**.
3. Under **Rules**, select **Add**.
4. Under **Validate details**, choose **Needs a SAME ANSWER receipt**.
5. Add the rule and save the workflow.

If the result is missing or differs from **SAME**, Jira keeps the item open and shows this message.

> This work item needs a SAME ANSWER receipt from Before It Breaks before it can close.

Anyone who can edit the item can change its properties, so this reminder cannot prove the result.

## With a colleague

- **Make a Jira work item** puts the repair, the day and the receipt in front of the person who does the work. You see the exact text first. You approve it once.
- Paste a receipt link in a Jira comment. It becomes a card that checks itself.
- Press **Receipts** at the top of the first screen. It lists up to 10 work items on your site that carry one of our receipts, newest first. Each row is read back from Teamwork Graph as you. Its result comes from the signed receipt, not from the link text. A row shows that the work item carries a receipt our app signed. The receipt names what it checked.
- On a result, press **Ask the agent about this check**. Rovo opens with our agent and the proof id of that check.
- In Rovo, choose the agent **Before It Breaks** and ask **What breaks next in my app?** A basic question uses 10 Rovo credits of your site. The agent and the weekly rule below need Rovo on your site. Everything else works without it.

## From an AI assistant (MCP)

Ask Rovo or an MCP client to **check the sample on my Jira**. The `run-check` tool returns the result, four counts and a receipt link.
The other tools are **Check calls**, **Get repair**, **Check repair**, **Get proof**, **Check a work item receipt**, **Propose work** and **What breaks next**. Each tool reads Jira as you, so it sees only what you see. **Propose work** shows a person the work items first and writes nothing until they approve.

1. An admin turns the tools on once per site. In Atlassian Administration open **Apps**, then **Sites**, your site, then **Connected apps**. Choose **Before It Breaks**, then **Details** and **Tools**. Select **Expose tools to MCP-compatible apps**, then **Enable tools**.
2. Add this address to your client as a remote MCP server: `https://mcp.atlassian.com/forge/19d68ee0-6bcf-4267-b66d-f8e806285716`
3. Your client opens an Atlassian page. Choose your site and approve.
4. Ask: **What breaks next in my app?**

We checked the first six tools on 16 December 2026. On 20 December 2026 we checked `run-check` with Codex CLI as the client: it gave **SAME ANSWER**, and `get-proof` gave back the same proof id. The same day our own Streamable HTTP client ran `run-check` and `check-receipt` on the production app, and both gave **SAME ANSWER**. Our Streamable HTTP client sent `MCP-Protocol-Version: 2025-03-26`. Atlassian's gateway may refuse a newer version ("Protocol or method header mismatch").

For `get-proof`, set `proof_id` to the full **Proof id** under **Details** on the result or to `proofId` from `next-breaks` or `run-check`.

## Every Monday, by itself (Jira Automation)

1. Make a rule in Jira Automation. Trigger: **Scheduled**, every Monday at 9:00, with a JQL search for the work item that gets the note, for example your epic.
2. Add the action **Use agent** and choose **Before It Breaks**. The first time, Automation asks an admin to connect it to Rovo. Ask: **What breaks next in my app?**
3. Add the action **Comment on work item** with the text `{{agentResponse}}`.
4. Press **Run now**. The work item gets a comment with the call, the file and line, the day it stops and the receipt.

## Come back on 30 January 2027

Atlassian turns off the first eight of these calls on 30 January 2027. Our daily check reads one of the old calls and records the day it stops answering: [monitor.md](monitor.md).

Once Jira answers 410, the [public page](https://beforeitbreaks.vercel.app) says so.
