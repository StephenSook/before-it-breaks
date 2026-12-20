# Open a repair for review

Before It Breaks opens one pull request from a new `bib/` branch. It commits only the checked repair. It never updates an existing branch or merges a request.

Anyone who can use the app on the Jira site named in `.before-it-breaks` can open a pull request in that repository. A person must always merge it on GitHub.

## Connect a public repository

1. Open the GitHub App installation link from the app owner.
2. Choose the account that owns the repository.
3. Select **Only select repositories**, choose the repository and install the App.
4. Commit `.before-it-breaks` at the root of the branch you want to repair. Put only your Jira site address on one line, such as `https://example.atlassian.net`. This file is public.
5. Scan that branch in Jira. Run the whole repair on live Jira. The result must be **SAME ANSWER** with a signed receipt.
6. Check the branch and patch in the preview. Approve once within 15 minutes. If the branch changes, scan it again.

The public sample needs no setup. Its default branch must still match the bundled sample and its two supporting files.

Only a person on the Jira page opens a pull request. The `propose-work` tool does not take pull requests: it tells the agent to send the person to the page.

The public request shows the check time and a signed receipt without the maker's label. It shows a count only when the app checked that count itself. It contains no Jira item text or site address. A person must review the change.

## GitHub permissions

| Permission | Why the App needs it |
| --- | --- |
| Metadata, read | Read the repository ID and default branch. |
| Contents, write | Check file hashes and create the repair commit on one new branch. |
| Pull requests, write | Open the request and read its status. In the sample only, comment on and close old requests from the App. |

Each token covers one repository. The App uses a read-only token to check the repository and the request status. It asks for write access only after you approve and the checks pass. The App checks GitHub for an open request for the same Jira installation and patch. The sample allows up to 20 open requests from the App.

Through 15 February 2027 UTC, the App can free space by closing up to five of its own sample requests over 24 hours old, oldest first. If you still cannot open a request, download the patch instead.

If a reply is lost, check the request status first. An interrupted request can leave a branch without a pull request.

## Remove access

Remove `.before-it-breaks` from the branch to stop new requests for that site. To remove GitHub access, open the owning account's **Settings**, find **Installed GitHub Apps** and choose **Configure**. Remove the repository or uninstall the App. Existing branches and requests stay on GitHub.
