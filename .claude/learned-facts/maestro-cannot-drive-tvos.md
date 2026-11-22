# Maestro cannot drive a tvOS simulator

**Date**: 2026-11-22
**Category**: build-and-tooling
**Key files**: `e2e/bench/maestro.py`, `e2e/suites/screenshots/README.md`

## Detail

`maestro test` against an Apple TV simulator (Maestro 2.11.0, tvOS 26.x) hangs with no output until the runner's timeout stops it, even for a flow that only launches Settings. tvOS support is an unmerged pull request (mobile-dev-inc/Maestro#2067). `xcrun simctl io <udid> screenshot` does capture a tvOS simulator, so capture is fine and input is the gap: `simctl` has no key press, and `idb` and `axe` are not installed. Appium's XCUITest driver supports tvOS. Android TV is a different case: Maestro drives it with `Remote Dpad Up`, `Down`, `Left`, `Right` and `Center`.
