/**
 * Query families written to disk, by the first element of their key. The
 * cache is saved as one JSON string on the JS thread, so everything here is
 * paid for at every save and at launch. Two things read it back:
 *
 * - The next launch: Home rows and the libraries list show at once while
 *   they refetch, and the user's media preferences and server info are small.
 * - Offline music: albums, artists and playlists stay browsable without the
 *   server, which is why the cache is persisted at all.
 *
 * Downloaded video does not need it: offline mode reads the download store.
 * Library grids, item pages, search, Seerr, Streamystats and Live TV are left
 * out; the library grids alone were most of a session's cache.
 */
export const PERSISTED_QUERY_FAMILIES: readonly string[] = [
  "home",
  "user-views",
  "authUser",
  "jellyfin",
  "playlist-tracks-status",
];

/** Families persisted by prefix: every music browsing query. */
export const PERSISTED_QUERY_FAMILY_PREFIXES: readonly string[] = ["music-"];
