const HOME = "/(auth)/(tabs)/(home)";

// A season number the way the payload builder writes it: digits and nothing
// else.
const SEASON_INDEX = /^\d+$/;

interface ItemPageTarget {
  id: string;
  type?: string;
  seriesId?: string;
  seasonIndex?: string;
}

/**
 * The item destination relative to its stack. Encode decoded link values
 * before putting them back into a path.
 */
export function getItemPagePath({
  id,
  type,
  seriesId,
  seasonIndex,
}: ItemPageTarget): string {
  if (type === "Series") {
    return `/series/${encodeURIComponent(id)}`;
  }

  // The same landing a season card has inside the app (getItemNavigation):
  // the series page with that season selected. Without the series there is
  // nothing to open but the item page, which is what a tile published before
  // the link carried it still gets.
  if (type === "Season" && seriesId) {
    const season =
      seasonIndex && SEASON_INDEX.test(seasonIndex)
        ? `?seasonIndex=${seasonIndex}`
        : "";
    return `/series/${encodeURIComponent(seriesId)}${season}`;
  }

  return `/items/page?id=${encodeURIComponent(id)}`;
}

/** Where the `streamyfin://topshelf/item` link from `payload.ts` lands. */
export function getTopShelfItemPath(item: ItemPageTarget): string {
  return `${HOME}${getItemPagePath(item)}`;
}
