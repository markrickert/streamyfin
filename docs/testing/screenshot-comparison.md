# Comparing screenshots between two builds

Use this when a change is meant to leave the look alone and you want to prove it, or to find
where it did not: a color or token refactor, a styling dependency bump, a React Native or Expo
upgrade. It captures the same screens on two builds, diffs them, and ranks the screens by how far
they drifted.

It answers "which screens moved, and to what". It is not a pixel-perfect gate: a screen counts as
changed only when it drifts further than two runs of the same build drift from each other.

The suite lives in `e2e/suites/screenshots/` (flows, `compare.ts`, masks, `run.sh`). Its README is
the short reference; this page is the whole procedure. A worked example is in
[reports/2026-11-22-colors-refactor-phones.md](reports/2026-11-22-colors-refactor-phones.md).

## What is covered

| Platform | Status |
| --- | --- |
| iOS phone | Covered, Maestro on a simulator |
| Android phone | Covered, Maestro on an emulator |
| Android TV | Not yet. Needs D-pad flows (`Remote Dpad Up`, `Down`, `Left`, `Right`, `Center`) and a TV build |
| Apple TV | Not yet. Maestro cannot drive tvOS, see the learned fact `maestro-cannot-drive-tvos` |

## What you need

- Maestro 2.11 or later, `bun`, Xcode with an iPhone simulator, an Android emulator.
- Two refs to compare, `before` and `after`, each built with the JS bundle embedded.
- A Jellyfin account whose content stays frozen for the run. The flows never play or change
  anything, and Continue Watching must not move, or Home differs for reasons unrelated to the build.
  Use a throwaway account on a server nobody else signs in to.
- Optional, for the Seerr screens: a Seerr server, and a user on the Jellyfin server that Seerr
  itself is linked to, with the same name and password as the account above. The app signs in to
  Seerr with the Jellyfin username and password, checked against Seerr's own Jellyfin.
- Free disk: about 16 to 19 GiB per worktree after a phone build. Check before starting.

## 1. Configure the instance

Nothing instance-specific is committed. Copy `e2e/suites/screenshots/.env.example` to
`e2e/suites/screenshots/.env.local` (ignored by git) and fill it in, or export the same variables:

```sh
MAESTRO_JELLYFIN_URL=...   MAESTRO_JELLYFIN_USER=...   MAESTRO_JELLYFIN_PASS=...
MAESTRO_SEERR_URL=...      MAESTRO_SEERR_PASS=...
```

Maestro only passes variables prefixed `MAESTRO_` to a flow. `run.sh` loads the file, refuses to
start when a variable the flow needs is missing, and a value already in the shell wins over the
file. The values never appear in the echoed command.

## 2. Prepare each device once

Android emulator, to freeze the status bar:

```sh
adb shell settings put global sysui_demo_allowed 1
demo() { adb shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null; }
demo enter
demo clock -e hhmm 1200
demo battery -e level 100 -e plugged false
demo network -e wifi show -e level 4 -e fully true
demo notifications -e visible false
```

iOS simulator:

```sh
xcrun simctl status_bar <udid> override --batteryState charged --batteryLevel 100 \
  --wifiMode active --wifiBars 3 --cellularMode active --cellularBars 4 --dataNetwork wifi
e2e/suites/screenshots/run.sh ios-disable-autofill /tmp/shots-setup <udid>
```

The iOS 26 runtime rejects `--time`, so the clock stays live and `masks-ios-phone.json` blacks out the
top strip. `ios-disable-autofill` turns off Password AutoFill, which otherwise covers every secure
field with a "Strong Password" overlay that nothing can type into. Both devices must use en-US.

## 3. Build both refs

Build each ref in its own git worktree, so neither build clobbers the other's `ios/` and `android/`:

```sh
git worktree add ../streamyfin-shots-before <before ref>
git worktree add ../streamyfin-shots-after  <after ref>
# in each worktree:
bun i
EXPO_TV=0 bun run prebuild
```

iOS simulator build, the output path must sit inside the worktree:

```sh
mkdir shots-out
EXPO_TV=0 bun scripts/ios/build-ios.ts --production --simulator --output "$PWD/shots-out/ios.app"
```

Android release build, with the node version set because a fresh worktree has none for the asdf shim:

```sh
cd android && ASDF_NODEJS_VERSION=<installed> NODE_ENV=production EXPO_TV=0 ./gradlew assembleRelease
# app/build/outputs/apk/release/app-release.apk
```

Keep the `.app` and the `.apk`, then delete `shots-out/DerivedData` to recover about 10 GiB.

A build that does not compile is a finding, not a setup problem. Building the refactored ref is
what showed that a new generated Swift file was missing from the download widget's explicit source
list in `plugins/withDownloadLiveActivity.ts`.

## 4. Capture

Both builds share one app id, so install one, capture it, then install the other. For each build,
with `<out>` a folder per build (`before`, `after`) and `<dev>` the device id:

```sh
S=e2e/suites/screenshots/run.sh
$S bootstrap-login-mobile <out>-boot <dev>    # fresh sign-in, captures 00-login and 00-intro
$S bootstrap-seerr-mobile <out>-boot <dev>    # skip when the Seerr screens are not wanted
$S mobile                 <out>      <dev>    # tabs, library, settings, sessions, item details
$S seerr-mobile           <out>      <dev>    # discover, search, detail
```

Then run the `before` build a second time into `noise`, with the same Seerr state. Its drift against
`before` is the per-screen floor. Both sides must be captured in the same state: a build with Seerr
connected has a Library | Discover switch on Search, a build without it does not, and the difference
shows up as drift.

## 5. Compare

```sh
bun e2e/suites/screenshots/compare.ts --before <dir>/before --after <dir>/after \
  --noise <dir>/noise --out <dir>/final --masks e2e/suites/screenshots/masks-<platform>.json
```

It writes `<screen>.png` (before, after and a diff, side by side) for every screen and a
`summary.md`. Run it again on the `-boot` folders for the first-run screens.

Reading the table:

- **Drift** is the share of pixels that differ by more than a 0.1 color distance.
- **Noise floor** is the same measure between two runs of the `before` build.
- **Verdict** is `changed` when drift is over 0.05% and over twice the floor.
- **Main color shifts** lists the exact colors that became other colors, most frequent first. A flat
  fill repeats one pair thousands of times, so the top pairs read as the token change itself.
  Match the hex values against `constants/Colors.ts` on each ref. A pair going the other way, to a
  brighter color, is worth a look: it can be an element the change missed.

To find what a pair is, locate its pixels: the bounding box of one before and after pair on a
single shot says whether it is a tab pill, a badge or a one-pixel line.

## 6. Put it in a PR

Attach the composites of the `changed` screens and paste `summary.md`. Do not commit the images.
Before posting, open the Settings composite: the session token and the build's commit SHA are
masked by `masks-<platform>.json`, and the Server row still shows the server's hostname.

## 7. Clean up

- Sign the throwaway user out of the app, which revokes the token the raw captures still show.
- Remove the worktrees and their build output.
- Android: `adb shell am broadcast -a com.android.systemui.demo -e command exit`.
  iOS: `xcrun simctl status_bar <udid> clear`.
- Turn Password AutoFill back on in the simulator if it matters to you.

## When a result looks wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| A screen drifts 40% or more between two runs of the same build | The shot caught a blank frame, a skeleton or a fade | Wait on visible text, or settle with an optional wait for a string that is never shown. `waitForAnimationToEnd` returns at once when nothing animates |
| One extra control on a screen of one build | The two builds were captured in different Seerr states | Capture both with the same bootstrap steps |
| `Element not found` for a tab on iOS after opening Search | The open Search tab collapses the tab bar | Tap Home first, as `mobile.yml` does |
| `More` taps the wrong control on iOS | The Library header menu is also labelled More | Tap the tab by position, `_tap-more.yml` |
| `Element not found: Settings` on iOS | The row label wraps its icon glyphs | Match `.*Settings.*` |
| The URL field ends in `url` on iOS | The tap leaves the cursor at the start, so `eraseText` leaves what follows it | Tap right of the text, then erase |
| The Seerr password field never takes input | Password AutoFill is on | Run `ios-disable-autofill` once |
| A "Log in" tap fails on iOS | Dismissing the keyboard already submitted the form | The tap is optional |
| Gradle fails with exit 126 on `node` | The asdf shim has no version in the new worktree | Set `ASDF_NODEJS_VERSION` |
| The refactored ref does not compile | A real defect in the change | Fix it on the ref, then rebuild |

## Adding a screen or a platform

A new screen is a few lines in a flow, ending in `takeScreenshot: <NN-name>`, run on both builds.
Selectors must exist on both: match text, not a style, and prefer a testID that already ships. If a
screen prints something that must not reach a PR, add a region to the masks file as fractions of the
image.

A TV platform needs its own prebuild (`EXPO_TV=1 bun run prebuild:tv`, which wipes `ios/` and
`android/`), so build it in a worktree of its own. Android TV can reuse the Maestro flows with D-pad
keys and a focus assertion after each press. Apple TV needs a different input driver.
