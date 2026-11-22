# Comparing screenshots between two builds

Use this when a change is meant to leave the look alone and you want to prove it, or to find
where it did not: a color or token refactor, a styling dependency bump, a React Native or Expo
upgrade. It captures the same screens on two builds, diffs them, and ranks the screens by how far
they moved.

It answers "which screens moved, and to what". It is not a pixel-perfect gate: a screen counts as
changed only when it moves further than two runs of the same build move from each other.

The suite lives in `e2e/suites/screenshots/` (flows, `tvos.sh`, `compare.ts`, masks, `run.sh`). Its
README is the short reference; this page is the whole procedure. A worked example is in
[reports/2026-11-22-colors-refactor.md](reports/2026-11-22-colors-refactor.md).

## What is covered

| Platform | Driver |
| --- | --- |
| iOS phone | Maestro on a simulator |
| Android phone | Maestro on an emulator |
| Android TV | Maestro on an emulator, with D-pad keys and taps on the tab bar |
| Apple TV | `tvos.sh`: AppleScript keystrokes into DeviceHub, `simctl` for capture. Maestro cannot drive tvOS, see the learned fact `maestro-cannot-drive-tvos` |

## What you need

- Maestro 2.11 or later, `bun`, Xcode with simulators, an Android emulator.
- Two refs to compare, `before` and `after`, each built with the JS bundle embedded.
- A Jellyfin account whose content stays frozen for the run. The flows never play or change
  anything, and Continue Watching must not move, or Home differs for reasons unrelated to the build.
  Use a throwaway account on a server nobody else signs in to.
- Optional, for the phone Seerr screens: a Seerr server, and a user on the Jellyfin server that Seerr
  itself is linked to, with the same name and password as the account above. The app signs in to
  Seerr with the Jellyfin username and password, checked against Seerr's own Jellyfin.
- For Apple TV: Accessibility access for the terminal that runs `tvos.sh`, because it sends
  keystrokes.
- Free disk: about 16 to 19 GiB per worktree after a phone build, and about 10 GiB more for a tvOS
  build. Check before starting.

## 1. Configure the instance

Nothing instance-specific is committed. Copy `e2e/suites/screenshots/.env.example` to
`e2e/suites/screenshots/.env.local` (ignored by git) and fill it in, or export the same variables:

```sh
MAESTRO_JELLYFIN_URL=...   MAESTRO_JELLYFIN_USER=...   MAESTRO_JELLYFIN_PASS=...
MAESTRO_SEERR_URL=...      MAESTRO_SEERR_PASS=...
```

Maestro only passes variables prefixed `MAESTRO_` to a flow. `run.sh` and `tvos.sh` load the file,
refuse to start when a variable they need is missing, and a value already in the shell wins over the
file. The values never appear in the echoed command.

## 2. Prepare each device once

Android phone emulator, to freeze the status bar:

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
field with a "Strong Password" overlay that nothing can type into. Every device must use en-US.

Android TV emulator: start it with `-gpu host`. Without it every screenshot, the launcher included,
comes back blank.

```sh
"$ANDROID_HOME/emulator/emulator" -avd AndroidTV_API36 -gpu host -no-snapshot -no-audio
```

Apple TV: Xcode 27 has no Simulator.app, its window is DeviceHub. Boot the Apple TV simulator, open
`/Applications/Xcode.app/Contents/Applications/DeviceHub.app`, and click "Apple TV 4K" in its sidebar so
its window is in front. The sidebar cannot be scripted, so that one click is by hand. A TV has no
status bar to freeze.

## 3. Build both refs

Build each ref in its own git worktree, so neither build clobbers the other's `ios/` and `android/`:

```sh
git worktree add ../streamyfin-shots-before <before ref>
git worktree add ../streamyfin-shots-after  <after ref>
# in each worktree:
bun i
EXPO_TV=0 bun run prebuild      # phones; EXPO_TV=1 bun run prebuild:tv for the TV builds
```

A TV prebuild replaces `ios/` and `android/`, so build the phones first and keep their apps, or give
each variant a worktree of its own.

iOS simulator build, the output path must sit inside the worktree:

```sh
mkdir shots-out
EXPO_TV=0 bun scripts/ios/build-ios.ts --production --simulator --output "$PWD/shots-out/ios.app"
```

Android release build, for the phone (`EXPO_TV=0`) and for Android TV (`EXPO_TV=1`, after a TV
prebuild):

```sh
cd android && NODE_ENV=production EXPO_TV=0 ./gradlew assembleRelease
# app/build/outputs/apk/release/app-release.apk
```

Apple TV simulator build. `build-ios.ts --simulator` passes `-sdk iphonesimulator` and cannot build a
tvOS app, so call `xcodebuild` directly:

```sh
EXPO_TV=1 NODE_ENV=production xcodebuild -workspace ios/Streamyfin.xcworkspace -scheme Streamyfin \
  -configuration Release -sdk appletvsimulator -derivedDataPath "$PWD/shots-out/DerivedData" \
  ONLY_ACTIVE_ARCH=NO CODE_SIGNING_ALLOWED=NO build
# shots-out/DerivedData/Build/Products/Release-appletvsimulator/Streamyfin.app
```

Keep the `.app` and the `.apk`, then delete `shots-out/DerivedData` to recover about 10 GiB.

A build that does not compile is a finding, not a setup problem. Building the refactored ref is
what showed that a new generated Swift file was missing from the download widget's explicit source
list in `plugins/withDownloadLiveActivity.ts`.

## 4. Capture

Both builds share one app id, so install one, capture it, then install the other. Installing over the
other build keeps the app's data, so the session survives the swap: sign in once per device, and again
only when the app is signed out. For each build, with `<out>` a folder per build (`before`, `after`) and
`<dev>` the device id:

```sh
S=e2e/suites/screenshots/run.sh
$S bootstrap-login-mobile <out>-boot <dev>    # phones: fresh sign-in, captures 00-login and 00-intro
$S bootstrap-seerr-mobile <out>-boot <dev>    # skip when the Seerr screens are not wanted
$S mobile                 <out>      <dev>    # tabs, library, settings, sessions, item details
$S seerr-mobile           <out>      <dev>    # discover, search, detail

$S bootstrap-login-tv     <out>-boot <dev>    # Android TV: sign in with the D-pad, once
$S tv                     <out>      <dev>    # Android TV: tabs, library, settings and its modal

e2e/suites/screenshots/tvos.sh install <Streamyfin.app>    # Apple TV: install over the other build
e2e/suites/screenshots/tvos.sh screens <out>               # signs in first only when signed out
```

Then run the `before` build a second time into `noise`, with the same state. Its difference from
`before` is the per-screen floor. Both sides must be captured in the same state: a phone build with
Seerr connected has a Library | Discover switch on Search, a build without it does not, and the
difference shows up as drift.

On TV, never press Select or tap a title: Center on a Home card starts playback, which changes the
account, and Select on a toggle changes a setting. The TV flows open only the tabs, the Movies grid and
the Inactivity timeout modal, and choose nothing in it.

## 5. Compare

```sh
bun e2e/suites/screenshots/compare.ts --before <dir>/before --after <dir>/after \
  --noise <dir>/noise --out <dir>/final --masks e2e/suites/screenshots/masks-<platform>.json
```

It writes `<screen>.png` (before, after and a diff, side by side) for every screen and a
`summary.md`. Run it again on the `-boot` folders for the first-run screens.

### Reading the table

- **Drift** is the share of pixels that `pixelmatch` calls different, at a 0.1 color distance. It
  sees a new color, a moved element, new content.
- **Shifted** is the share of pixels with a channel that moved by 12 or more. It sees a small, even
  change such as white text becoming `#ECEDEE`, which `pixelmatch` does not call a difference.
- **Noise floor** and **Shift floor** are the same two measures between two runs of the `before`
  build.
- **Verdict** is `changed` when drift is over 0.05% and over twice its floor, or when the shifted
  share is over 0.02% and over twice its floor.
- **Main color shifts** lists the exact colors that became other colors, most frequent first. A flat
  fill repeats one pair thousands of times, so the top pairs read as the token change itself.
  Match the hex values against `constants/Colors.ts` on each ref. A pair going the other way, to a
  brighter color, is worth a look: it can be an element the change missed.

To find what a pair is, locate its pixels: the bounding box of one before and after pair on a
single shot says whether it is a tab pill, a badge or a one-pixel line.

A screen with random art, such as the TV Library's row backdrops, shows a large floor. Mask its
content in the masks file and judge the rest of the screen.

## 6. Put it in a PR

Attach the composites of the `changed` screens and paste `summary.md`. Do not commit the images.
Before posting, open the Settings composite: on the phones the session token and the build's commit
SHA are masked by `masks-<platform>.json`, and the Server row still shows the server's hostname.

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
| Gradle fails with exit 126 on `node` | A node version manager's shim has no version set in the new worktree | Set a node version for the worktree, in your manager's own way |
| The refactored ref does not compile | A real defect in the change | Fix it on the ref, then rebuild |
| Android TV screenshots are blank | The TV emulator runs without a GPU | Start it with `-gpu host` |
| Tapping a row or card on TV does nothing | TV rows take the D-pad, not touch; only the tab bar answers a tap | Move the focus with D-pad keys. Never Select a Home card |
| The Android TV login ends with "Save this account" switched on | Down and Center after the password toggled it instead of reaching Log in | Tap Log in, as `bootstrap-login-tv.yml` does |
| `build-ios.ts` builds the wrong SDK for tvOS, or `xcodebuild` fails on `ExpoModulesJSI` | The script hard-codes `-sdk iphonesimulator` | Call `xcodebuild` with `-sdk appletvsimulator`, as in step 3 |
| `tvos.sh` presses do nothing | DeviceHub is not showing the Apple TV, or its display was not clicked | Select the Apple TV in the sidebar; `tvos.sh` clicks the display itself |
| `osascript is not allowed assistive access` | The terminal has no Accessibility permission | Allow it in System Settings > Privacy & Security > Accessibility |
| Menu on the tvOS keyboard throws the typed text away | Menu cancels | Commit with the keypad Enter key (code 76), as `tvos.sh` does |
| `simctl io screenshot` fails with `Operation not permitted` | The target file exists | Write to a new file name |

## Adding a screen or a platform

A new screen is a few lines in a flow, ending in `takeScreenshot: <NN-name>` (a `shot` call in
`tvos.sh`), run on both builds. Selectors must exist on both: match text, not a style, and prefer a
testID that already ships. If a screen prints something that must not reach a PR, or shows random
art, add a region to the masks file as fractions of the image.

A TV platform needs its own prebuild (`EXPO_TV=1 bun run prebuild:tv`, which wipes `ios/` and
`android/`), so build it in a worktree of its own or after the phone builds are kept. TV flows move the
focus with D-pad keys. Press them one at a time with a wait, because a key that follows another too
fast is dropped. After a text field closes, the focus is not where it was, so press Up several times to
reach an edge before counting Downs.
