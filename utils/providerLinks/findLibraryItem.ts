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

/** What a link's lookup found, with what it cost for the benchmark. */
export type LibraryLookup =
  | { kind: "hit"; item: { Id: string; Type: BaseItemKind }; requests: number }
  | { kind: "miss"; requests: number; scanned: number };

// An IMDb id names a movie or a series; a TVDB link only a series.
const ITEM_TYPES: Record<LinkProvider, BaseItemKind[]> = {
  imdb: ["Movie", "Series"],
  tvdb: ["Series"],
};

// The key Jellyfin stores each provider's id under in ProviderIds.
const PROVIDER_KEY: Record<LinkProvider, string> = {
  imdb: "imdb",
  tvdb: "tvdb",
};

const providerIdOf = (item: BaseItemDto, provider: LinkProvider) => {
  const ids = item.ProviderIds ?? {};
  const key = Object.keys(ids).find(
    (name) => name.toLowerCase() === PROVIDER_KEY[provider],
  );
  return key ? ids[key]?.trim().toLowerCase() : undefined;
};

/**
 * The movie or series of the active user's libraries that carries a link's
 * provider id. Stock Jellyfin filters on whether an item has an IMDb or TVDB
 * id, never on its value, so this pages through every such item the user can
 * see (the server applies their library access) and compares the ids here.
 *
 * Only a lookup that read the last page answers "miss". A failed page throws,
 * one that takes longer than `timeoutMs` included, so its caller cannot
 * mistake an unfinished search for an absent title; `signal` stops it between
 * and during requests.
 *
 * Several copies of a title (two libraries, two versions) all match; the
 * pages come back in a fixed order and the lowest id of the first page that
 * holds one is taken, so a link opens the same copy every time.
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
  link: ProviderLink;
  signal?: AbortSignal;
  pageSize?: number;
  timeoutMs?: number;
}): Promise<LibraryLookup> {
  let requests = 0;
  let scanned = 0;

  for (let startIndex = 0; ; startIndex += pageSize) {
    signal?.throwIfAborted();
    requests += 1;
    const { data } = await getLibraryApi(api).getItems(
      {
        userId,
        recursive: true,
        includeItemTypes: ITEM_TYPES[link.provider],
        hasImdbId: link.provider === "imdb" ? true : undefined,
        hasTvdbId: link.provider === "tvdb" ? true : undefined,
        fields: ["ProviderIds"],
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
    const items = data.Items ?? [];
    scanned += items.length;

    const match = items
      .filter(
        (item): item is BaseItemDto & { Id: string; Type: BaseItemKind } =>
          !!item.Id &&
          !!item.Type &&
          ITEM_TYPES[link.provider].includes(item.Type) &&
          providerIdOf(item, link.provider) === link.id,
      )
      .sort((a, b) => (a.Id < b.Id ? -1 : a.Id > b.Id ? 1 : 0))[0];
    if (match) {
      return {
        kind: "hit",
        item: { Id: match.Id, Type: match.Type },
        requests,
      };
    }
    // A short page is the last one.
    if (items.length < pageSize) return { kind: "miss", requests, scanned };
  }
}
