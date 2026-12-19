# Before It Breaks Receipts

Point the camera at a receipt square, or choose **Read a photo**. The photo option also works with the camera off.
The reader shows what the app signed, including the counts and the day in UTC. A signature does not prove the counts are right.

## How it works

The reader accepts a bare receipt or `https://beforeitbreaks.vercel.app/r#` followed by a receipt or set.
A set has up to five receipts separated by `~`. Each receipt can have up to 800 characters.

Metro bundles [the website verifier](../web/verify.ts) with the Rust checker and public keys in `checker/`.
A hidden WebView runs this local page. The check sends nothing. It works offline with a printed square or a photo stored on the phone.
**Privacy** opens the privacy policy in your browser. **Open the full receipt** opens the checker in your browser.
The receipt stays after the `#` in the link.

## Install and check

Use the full repository, Node 22.24 or newer and the Rust toolchain in [rust-toolchain.toml](../rust-toolchain.toml).
The app has its own lockfile. Run these commands from this folder.

```sh
npm ci
npx expo install --check
npx expo-doctor
npx tsc --noEmit
npm test
npx expo export --platform android
npx expo export --platform ios
```

The tests build both Rust packages selected by [the site build](../web/build.mjs) with one Cargo job.
They compare the checker and keys byte for byte and check both SHA-256 values in `checker/manifest.json`.
A missing build fails the tests. Rust can embed host-specific path separators. Compare on the host used to create the copy (Windows).
After an intentional checker or key change, run `npm run sync-checker`, review the three files, then restart Metro and run the checks again.

## Build

Use a linked Expo project and a signed-in EAS CLI. Keep the parent repository available to Metro.
The preview profile builds an Android APK and an iOS simulator app.

```sh
eas build --profile preview --platform android
eas build --profile preview --platform ios
```

The production profile builds an Android App Bundle and an iOS store build.

```sh
eas build --profile production --platform android
eas build --profile production --platform ios
```

On both phones, try a real square in airplane mode. Deny camera access and try a saved photo.
Check the result at 200% text size with VoiceOver or TalkBack. Check that only the browser button opens the receipt link.

The icon uses the [website stamp](../web/icons.mjs). The fonts come from the site's [Archivo](assets/LICENSE-archivo.txt)
and [Geist Mono](assets/LICENSE-geist-mono.txt) files, converted to TrueType for native use.
