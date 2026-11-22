# What Maestro can see differs on iOS: glyph labels, hidden sheets, a collapsing tab bar

**Date**: 2026-11-22
**Category**: build-and-tooling
**Key files**: `e2e/suites/screenshots/flows/mobile.yml`, `e2e/suites/screenshots/flows/_tap-more.yml`, `e2e/suites/screenshots/flows/bootstrap-login-mobile.yml`

## Detail

The same flow needs four iOS accommodations. A list row's label is its icon glyphs around the text (`"<glyph>, Settings, <glyph>"`), and a selector matches the whole label, so use `.*Settings.*`. The contents of a bottom sheet, the intro sheet included, are not in the tree, only its `Bottom Sheet` container, so a button in it is tapped by position. The label "More" is on both the tab and the Library header's menu button, so the tab is tapped by position. On iOS 26 an open Search tab collapses the tab bar to a Home button and the field, so tap Home before the next tab. `hideKeyboard` fails on iOS and is made optional.
