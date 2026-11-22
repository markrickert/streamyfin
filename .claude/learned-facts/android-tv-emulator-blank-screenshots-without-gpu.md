# The Android TV emulator screenshots blank without `-gpu host`

**Date**: 2026-11-22
**Category**: build-and-tooling
**Key files**: `docs/testing/screenshot-comparison.md`

## Detail

`AndroidTV_API36` has `hw.gpu.enabled=no`. Started that way, `adb exec-out screencap` returns a blank white frame for every screen, the launcher included, and Maestro's `takeScreenshot` returns black, while `uiautomator dump` shows the whole UI. Start the emulator with `-gpu host` and capture works. The same AVD is fine for anything that reads the accessibility tree.
