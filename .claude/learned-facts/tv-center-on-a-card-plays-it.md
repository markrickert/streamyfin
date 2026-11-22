# On TV, Center on a Home card starts playback

**Date**: 2026-11-22
**Category**: testing
**Key files**: `e2e/suites/screenshots/flows/tv.yml`, `e2e/suites/screenshots/tvos.sh`

## Detail

A TV Home card is not a link to its page: Select (Center) plays the title. A script that walks the TV app with D-pad keys to "open an item" starts playback instead, and the Jellyfin server marks the title as played (play count 1, a last played date) within seconds. Touch does nothing on TV rows and cards, only the tab bar answers a tap, so a tap-based flow cannot reach a page either. A toggle in Settings flips on Select. Flows that must not change the demo account select only the server forms, tabs, a Library row and the Inactivity timeout row, which opens a modal and changes nothing until an option is chosen. To undo an accidental play, `DELETE /UserPlayedItems/<itemId>?userId=<id>` sets the title back to unplayed.
