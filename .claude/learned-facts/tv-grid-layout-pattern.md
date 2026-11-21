# TV Grid Layout Pattern

**Date**: 2026-01-25, revised 2026-11-21
**Category**: tv
**Key files**: `components/tv/`, `app/(auth)/(tabs)/(libraries)/[libraryId].tsx`

## Detail

`numColumns` divides the list's width evenly among its columns, so a card that
fills its column changes width with the window. That is why TV grids were
built as a ScrollView with `flexDirection: "row"`, `flexWrap: "wrap"`,
`justifyContent: "center"` and `gap`.

That layout mounts every item it is given and never unmounts one. For a grid
that grows as it is scrolled, such as a library, every page loaded stays
alive: thousands of cards and their artwork on an Apple TV HD.

A grid that grows uses a FlatList with a fixed card width: compute the column
count from the page width and the card width, and center the card in its cell
instead of stretching it. Every card keeps its width, and only the cards near
the screen are mounted. The TV library grid does this. It stays a FlatList,
not a FlashList, per `docs/conventions/tv.md`.

A short, fixed grid (a cast list, a season's episodes) can stay a flexWrap
ScrollView.

## Focus

The library grid sits inside one `TVFocusGuideView` that traps left and right,
so a press at the end of a short row stays in the grid instead of reaching the
tab bar. The toolbar is the list's header. Focus on a device is still to be
checked.
