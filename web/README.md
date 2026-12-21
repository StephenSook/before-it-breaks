# Check a call or a receipt

Open `/`. Under the question it shows one check that our app made on a real Jira, as its signed receipt ([recorded.ts](recorded.ts)).
The browser checks that receipt with the checker and the keys of `/r`, and only then writes its three counts and its day.
The picture named "New address, no repair" shows the row count and missing total from the [run record](../docs/runs/README.md). The receipt does not include this result.
A visitor who asks for less data starts that check with a button. Then choose the sample or paste JavaScript or TypeScript.
The first visit of a session opens with the app's way in and loads the Rust engine under it, so the first check is ready.
Every other visit loads the engine on demand. So does a visitor who asks for less motion or for less data.
After load the page asks `/old-call` for the result of the anonymous Jira check. The server caches the result for an hour and sends no Jira response text.
The worker reads the code as text and uses the bundled catalogue. After the first scan, it can work offline.
The sample comes from [backlog.js](../sample/src/backlog.js) and [its manifest](../sample/manifest.yml) at build time.
Calls without a repair still appear with their file, line and any date Atlassian gave.
Each patch applies to the original input. Only the Jira app can run the proof.

The phone camera opens the full link. The browser checks the signature and compares the signed facts on the device.
This records one comparison at one time. It cannot replay the original Jira reads or prove the app got them right.
Anyone with the link can read the receipt, including the app name and counts.
For a pull request, expand its number to see the public GitHub URL and the full commit ID the app checked.
The receipt page has no way in. A person points a phone at a code to see one check, so nothing stands before the answer.
Every page waits for our two typefaces before it is drawn, for 1.2 seconds at most, so no line moves when they arrive.

## Share one receipt

Nothing changes for a normal `/r#...` link. The fragment stays in the browser.
After one receipt verifies, **Make a badge** prepares README Markdown and a preview link on the device.
Copying either sends no request. Opening the badge or preview sends the receipt to the server in the query string.
That includes requests from chat previews and image proxies. Share only receipts you want others to read.

Both functions use the same Rust checker and public keys as the browser. Both show the signed UTC day and any limits on the result.
A check made as you leaves the app result unproven. A single call is marked **ONE CALL**.
The badge marks an approximate repaired count with **ABOUT**. If that count is missing, it keeps the warning without a number.
For exact counts, the badge uses the repaired count first, then the original or independent count if available.
Only a whole-code match under a day old with no cautions gets the pass colour.
The preview sends the reader on to the normal receipt page.
The functions neither save nor log receipts and return `Cache-Control: private, no-store, max-age=0`.
[Vercel runtime logs](https://vercel.com/docs/logs/runtime) can include query parameters. Check host logging before publication.

## Build and publish

1. Run `npm ci` at the repository root. Install the Rust toolchain in `rust-toolchain.toml`.
2. Add each app's **public** Ed25519 key to `web/keys.json`. Map its name to the unpadded base64url of the 32 raw public bytes.
   The public JWK field `x` has this form. Give a new key a new name. Keep earlier trusted keys for old receipts.
3. Run `node web/build.mjs`. It writes the static site and five self-contained functions to `web/dist`.
   Rebuild when keys change. An empty key list cannot verify a signature.
   Set `BIB_AGENT_KEY` in Vercel for the receipt agent. Use 32 random bytes encoded as base64url without padding.
   Changing this key invalidates earlier task and chat IDs.
   Keep these IDs private. They carry the work item reference and the reply, including the receipt link.
   If Forge sends no signed user ID, the agent asks Jira whose token it is and binds the IDs to that account. If Jira cannot say, the agent replies with an error and makes no ID.
4. Check that the Vercel project owns the host in `CHECKER_URL`. Run `vercel deploy --prod` from **only** `web/dist`.
   Include `vercel.json` and the `api` folder. The rewrites send `/badge.svg` to `/api/badge`, `/p` to `/api/p` and `/old-call` to `/api/old-call`.
   Jira posts to `/a2a/json-rpc` and `/atlassian/installed`. These routes use `/api/agent` and `/api/installed`.
   Keep the page rewrites and response headers. Disable injected scripts and analytics.
   `web/preview.png` is the picture for link previews. `node --experimental-strip-types web/preview.ts` draws it again
   from the built site and the recorded receipt. Do that after the recorded receipt or the look changes, and look at it.
5. Open a signed link in a signed-out browser. Check its date and numbers, then use **Change one number**.
   Check that the result becomes CHANGED AFTER SIGNING. Check the same link with each phone camera.

## App interface

The app calls the exports in `bib-wasm` with UTF-8 JSON. See [the working example](tests/samples.ts).
Each export returns JSON. Stop on an object with an `error` field.

1. Fill the [Receipt fields](../packages/contracts/src/index.ts). Set `signature` to an empty string.
2. Pass the receipt to `sign_text`. Decode its returned string with `Buffer.from(text, 'base64url')`.
   These bytes equal the array from `build_body`.
3. Sign those bytes inside the Forge function with Ed25519. Keep the private key in an encrypted Forge variable.
   The function can use `sign(null, bytes, privateKey).toString('base64url')` from `node:crypto`.
4. Set `signature` to that string. Pass the receipt to `short_encode` to get the fragment.
5. Call `check` with `{ receipt: fragment, keys, now: Date.now() }`. Compare the returned word to the expected result before sharing.
   `short_decode` only reads the fields. It does not check the signature.
6. Join `CHECKER_URL` from `@bib/contracts` and the fragment directly. The constant already ends in `#`.
   Use medium error correction and a white border of four squares. Allow at least 560 px on screen and 700 px in 1080p video.

### Version 1 limits

- Use 1 to 6 ASCII letters, digits, hyphens or underscores for `keyName`. Use at most 24 Unicode characters for `app`.
- Use lowercase hex. Supply 32 bytes each for source, patch, inputs and both salted hashes.
  Use the first 12 bytes for answers and the first 8 for executed code. Zero hashes cannot establish a match or difference.
- Keep cautions in verdict order, once each. Counts are whole numbers from 0 to 16,777,214 or null.
- Use Unix milliseconds for `madeAt` and `now`. Use `YYYY-MM-DD` in 2000 to 2127 for `callEnds`, or null.
- For a pull request, set `pullRequest.url` to the public GitHub pull request URL and `pullRequest.headSha` to the full commit ID.
  Both fields are signed. Leave out `pullRequest` for other checks.
- Use unpadded base64url for the 64 signature bytes and for the whole receipt. Allow up to 600 bytes or 800 characters with a pull request.
  Receipts without one still use at most 400 bytes or 534 characters.

## Offline check

After the first visit on HTTPS or localhost, the service worker keeps the static files and public keys.
It tries the network first on every page load. Removing a key takes effect on the next online load.
An offline check uses the last list the device received. The service worker never caches a receipt.

Build with `cargo build --locked -p bib-cli`. The binary uses the public keys present at build time.
To trust only a key you got separately, use `bib verify "LINK" --trusted-key NAME=PUBLIC_KEY`.
The first argument can also be the fragment alone. Use `bib verify --file PATH` for a raw short receipt.

Read the JSON `word` for the comparison. Exit 0 means the record is authentic and consistent, including a recorded NOT PROVEN.
Exit 1 rejects the record. Exit 2 means the command could not run.

## Local checks

Run these from the root in order. The first command builds both modules and the command line.
The browser test needs Playwright Chromium and WebKit. The last test needs FFmpeg with libx264.

```sh
npm test -- web/tests/receipt.test.ts
node --experimental-strip-types web/tests/browser.ts
node --experimental-strip-types web/tests/camera.ts
```

The tests create temporary key pairs. The local server supplies a test public key without changing the published files.
The camera test checks decoded pixels. Physical scans are a separate check.
