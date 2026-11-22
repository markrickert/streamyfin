# Screenshot comparison

The full procedure, with builds, device setup and troubleshooting, is in
[docs/testing/screenshot-comparison.md](../../../docs/testing/screenshot-comparison.md). This page is the
short reference.

Captures the same screens on two builds and diffs them, so a change that should leave the
look alone (a color refactor, a styling dependency bump) shows where it did not. It answers
"which screens moved, and how", not "is this pixel-perfect": a screen counts as changed only
when it drifts further than two runs of the same build do.

## How it works

1. Build both refs for the platform with the JS bundle embedded (release APK, `ios:unsigned-build`
   with `--simulator`). A debug build is a dev client waiting for Metro.
2. Per build, on a device with a frozen status bar: run `bootstrap-login-mobile` (a fresh sign-in,
   which also captures `00-login` and `00-intro`), optionally `bootstrap-seerr-mobile`, then
   `mobile` and `seerr-mobile` into `<platform>/before` (or `after`). Android TV uses
   `bootstrap-login-tv` and `tv`; Apple TV uses `tvos.sh install` and `tvos.sh screens`.
3. Run the `before` build a second time into `noise`. Its difference from `before` is the floor.
4. `bun e2e/suites/screenshots/compare.ts --before <dir> --after <dir> --noise <dir> --out <dir>
   --masks masks-<platform>.json` writes a `before | after | diff` image per screen and a
   `summary.md` ranked by how far each screen moved. A screen is judged on two measures: `pixelmatch`
   drift, and the share of pixels whose color shifted by 12 or more, which catches a small even change
   such as white text becoming `#ECEDEE`.

Both builds are installed on one device in turn: they share an app id, and installing over the other
keeps the session. Nothing here plays an item or submits a Seerr request, and the Jellyfin account's Continue Watching must stay frozen, or the
Home screen differs for reasons that have nothing to do with the build.

## Configuration

Nothing instance-specific is committed. Copy `.env.example` to `.env.local` (ignored by git)
and fill it in, or export the same variables. `run.sh` loads the file, refuses to start when a
flow's variables are missing, and hands them to Maestro as `MAESTRO_*` variables, so they never
appear in the echoed command.

```sh
e2e/suites/screenshots/run.sh bootstrap-login-mobile e2e/reports/shots/android/before emulator-5554
e2e/suites/screenshots/run.sh mobile e2e/reports/shots/android/before emulator-5554
```

## Writing a flow

- Selectors must exist on both builds, since both run the same flow. Match text, not a style.
- The device language must be en-US. `maestro test` cannot set it.
- `waitForAnimationToEnd` returns at once when nothing animates, so it cannot wait for content. Wait on
  visible text, or settle with an optional wait for a string that is never shown.
- A row's label on iOS carries its icon glyphs, so match `.*Settings.*` rather than `Settings`.
- Screenshot names are the pairing key for `compare.ts`.
- `masks-<platform>.json` blacks out regions, as fractions of the image, on both sides before the diff.
  Use it for the session token and the build SHA on Settings, which must never reach a PR.

## Platforms

iOS and Android phones, Android TV and Apple TV are covered. Maestro drives Android TV with D-pad
keys and taps on the tab bar. It cannot drive tvOS (see the learned fact `maestro-cannot-drive-tvos`),
so `tvos.sh` sends the Siri Remote keys to DeviceHub with AppleScript. On TV, Center on a Home card
starts playback and Select on a toggle changes a setting, so the flows never press either.
