# TV Grid Layout Pattern

**Date**: 2026-01-25, revised 2026-10-15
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

A grid that grows uses FlashList instead, with a fixed card width: compute the
column count from the page width and the card width, and center the card in
its column instead of stretching it. Every card keeps its width, and only the
cards near the screen are mounted. The TV library grid does this.

A short, fixed grid (a cast list, a season's episodes) can stay a flexWrap
ScrollView.

## Focus

A flexWrap grid could sit inside one `TVFocusGuideView autoFocus`, which
caught the focus moving down from a toolbar wider than a short grid.
FlashList draws its own cells, so nothing can wrap them. The library grid
fills the empty end of a row shorter than the page with a focus guide whose
destination is the last card (`overrideItemLayout` gives the filler the
remaining span). A first row that is full needs nothing.
