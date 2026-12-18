import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  BaseItemKind,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getLibraryApi } from "@jellyfin/sdk/lib/utils/api";
import {
  PROVIDER_LINK_LOOKUP_PAGE_SIZE,
  PROVIDER_LINK_LOOKUP_REQUEST_TIMEOUT,
} from "@/constants/ProviderLinks";
import type { LinkProvider, ProviderLink } from "./parse";

/**
 * A title the library lookup can be asked for: a link's own provider id, or
 * the TMDB id Seerr names it by. TMDB numbers movies and series apart, so a
 * TMDB id comes with its media type.
 */
export type LibraryQuery =
  | ProviderLink
  | { provider: "tmdb"; id: string; mediaType: "movie" | "tv" };

/** What a link's lookup found, with what it cost for the benchmark. */
export type LibraryLookup =
  | { kind: "hit"; item: { Id: string; Type: BaseItemKind }; requests: number }
  | { kind: "miss"; requests: number; scanned: number };

// An IMDb id names a movie or a series; a TVDB link only a series; a TMDB id
// the one its media type says.
const ITEM_TYPES: Record<LinkProvider, BaseItemKind[]> = {
  imdb: ["Movie", "Series"],
  tvdb: ["Series"],
};
const itemTypesOf = (query: LibraryQuery): BaseItemKind[] => {
  if (query.provider !== "tmdb") return ITEM_TYPES[query.provider];
  return query.mediaType === "movie" ? ["Movie"] : ["Series"];
};

// The key Jellyfin stores each provider's id under in ProviderIds, compared
// without regard to case.
const providerIdOf = (
  item: BaseItemDto,
  provider: LibraryQuery["provider"],
) => {
  const ids = item.ProviderIds ?? {};
  const key = Object.keys(ids).find((name) => name.toLowerCase() === provider);
  const id = key ? ids[key]?.trim().toLowerCase() : undefined;
  return provider === "tvdb" ? id?.replace(/^0+/, "") : id;
};

/**
 * The movie or series of the active user's libraries that carries a link's
 * provider id, or the TMDB id Seerr knows the title by. Stock Jellyfin filters
 * on whether an item has an IMDb, TVDB or TMDB id, never on its value, so this pages through every such item the user can
 * see (the server applies their library access) and compares the ids here.
 *
 * Only a lookup that read the last page answers "miss". A failed page throws,
 * one that takes longer than `timeoutMs` included, so its caller cannot
 * mistake an unfinished search for an absent title; `signal` stops it between
 * and during requests.
 *
 * Stock Jellyfin orders by SortName, Name, then DateCreated. Finish only
 * the first matching name group, choosing the lowest matching item id.
 */
export async function findLibraryItem({
  api,
  userId,
  link,
  signal,
  pageSize = PROVIDER_LINK_LOOKUP_PAGE_SIZE,
  timeoutMs = PROVIDER_LINK_LOOKUP_REQUEST_TIMEOUT,
}: {
  api: Api;
  userId: string;
  link: LibraryQuery;
  signal?: AbortSignal;
  pageSize?: number;
  timeoutMs?: number;
}): Promise<LibraryLookup> {
  let requests = 0;
  const seen = new Set<string>();
  let match: { Id: string; Type: BaseItemKind } | undefined;
  let group: { sortName: string; name: string } | undefined;
  const itemTypes = itemTypesOf(link);

  while (true) {
    const startIndex = seen.size;
    signal?.throwIfAborted();
    requests += 1;
    const { data } = await getLibraryApi(api).getItems(
      {
        userId,
        recursive: true,
        includeItemTypes: itemTypes,
        hasImdbId: link.provider === "imdb" ? true : undefined,
        hasTvdbId: link.provider === "tvdb" ? true : undefined,
        hasTmdbId: link.provider === "tmdb" ? true : undefined,
        fields: ["ProviderIds", "SortName"],
        sortBy: ["SortName", "DateCreated"],
        sortOrder: ["Ascending"],
        startIndex,
        limit: pageSize,
        enableImages: false,
        enableUserData: false,
        enableTotalRecordCount: false,
      },
      { signal, timeout: timeoutMs },
    );
    const items = data.Items;
    if (
      !Array.isArray(items) ||
      (data.StartIndex != null && data.StartIndex !== startIndex)
    ) {
      throw new Error("Incomplete Jellyfin library page");
    }
    // Servers may cap a page below the requested limit. Only an empty
    // response proves exhaustion with total counts disabled.
    if (!items.length)
      return match
        ? { kind: "hit", item: match, requests }
        : { kind: "miss", requests, scanned: startIndex };
    for (const item of items) {
      // Repeated rows can mean the server ignored the offset or the
      // catalog shifted mid-scan. Either leaves library coverage unknown.
      if (typeof item.Id !== "string" || !item.Id || seen.has(item.Id))
        throw new Error("Invalid Jellyfin library page");
      seen.add(item.Id);
      if (
        match &&
        group &&
        (item.SortName !== group.sortName || item.Name !== group.name)
      ) {
        return { kind: "hit", item: match, requests };
      }
      if (
        item.Type &&
        itemTypes.includes(item.Type) &&
        providerIdOf(item, link.provider) === link.id &&
        (!match || item.Id < match.Id)
      ) {
        if (!match && item.SortName != null && item.Name != null) {
          group = { sortName: item.SortName, name: item.Name };
        }
        match = { Id: item.Id, Type: item.Type };
      }
    }
    // Without both keys the group boundary is unknown. Keep the lowest
    // matching id on this page without fetching the rest of the catalog.
    if (match && !group) return { kind: "hit", item: match, requests };
  }
}
