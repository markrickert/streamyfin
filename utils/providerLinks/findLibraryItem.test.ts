import { makeApi } from "@/test-utils/jellyfinApi";
import { findLibraryItem } from "./findLibraryItem";

const ITEMS = /\/Items(\?|$)/;
const startOf = (config: { url?: string }) =>
  Number(
    new URL(config.url ?? "", "https://jellyfin.example.com").searchParams.get(
      "startIndex",
    ),
  );

const page = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    Id: `m-${from + index}`,
    Type: "Movie",
    ProviderIds: { Imdb: `tt${String(from + index).padStart(7, "0")}` },
  }));

describe("findLibraryItem", () => {
  // The benchmark reads these counts: a miss costs one request per page,
  // plus the short one that ends it.
  test("reads every page before a miss, and counts what it read", async () => {
    const api = makeApi();
    api.mock.onGet(ITEMS).reply((config) => {
      const start = startOf(config);
      return [200, { Items: start < 6 ? page(start, 3) : page(start, 1) }];
    });

    const result = await findLibraryItem({
      api,
      userId: "user-1",
      link: { provider: "imdb", id: "tt0133093" },
      pageSize: 3,
    });

    expect(result).toEqual({ kind: "miss", requests: 3, scanned: 7 });
    expect(api.mock.history.get.map(startOf)).toEqual([0, 3, 6]);
  });

  test("ends on an empty page when the catalog fills the last one", async () => {
    const api = makeApi();
    api.mock.onGet(ITEMS).reply((config) => {
      const start = startOf(config);
      return [200, { Items: start < 3 ? page(start, 3) : [] }];
    });

    const result = await findLibraryItem({
      api,
      userId: "user-1",
      link: { provider: "imdb", id: "tt0133093" },
      pageSize: 3,
    });

    expect(result).toEqual({ kind: "miss", requests: 2, scanned: 3 });
  });

  test("stops at the page that holds the title", async () => {
    const api = makeApi();
    api.mock
      .onGet(ITEMS)
      .reply((config) => [200, { Items: page(startOf(config), 3) }]);

    const result = await findLibraryItem({
      api,
      userId: "user-1",
      link: { provider: "imdb", id: "tt0000004" },
      pageSize: 3,
    });

    expect(result).toEqual({
      kind: "hit",
      item: { Id: "m-4", Type: "Movie" },
      requests: 2,
    });
  });

  test("sends no request once aborted", async () => {
    const api = makeApi({ Items: [] });
    const controller = new AbortController();
    controller.abort();

    await expect(
      findLibraryItem({
        api,
        userId: "user-1",
        link: { provider: "tvdb", id: "121361" },
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    expect(api.mock.history.get).toHaveLength(0);
  });
});

// Seerr names a title by its TMDB id, which Jellyfin stores too. Stock
// Jellyfin filters on whether an item has one (hasTmdbId), not on its value.
describe("findLibraryItem by TMDB id", () => {
  const queryOf = (config: { url?: string }) =>
    new URL(config.url ?? "", "https://jellyfin.example.com").searchParams;

  test("asks for the media type's items that have a TMDB id", async () => {
    const api = makeApi({ Items: [] });

    await findLibraryItem({
      api,
      userId: "user-1",
      link: { provider: "tmdb", id: "1396", mediaType: "tv" },
    });

    const query = queryOf(api.mock.history.get[0]);
    expect(query.getAll("includeItemTypes")).toEqual(["Series"]);
    expect(query.get("hasTmdbId")).toBe("true");
    expect(query.get("hasImdbId")).toBeNull();
    expect(query.get("fields")).toBe("ProviderIds");
  });

  // TMDB numbers movies and series apart: movie 603 and series 603 are two
  // titles.
  test("never takes a series for a movie with the same TMDB id", async () => {
    const api = makeApi();
    api.mock.onGet(ITEMS).reply((config) => {
      const types = queryOf(config).getAll("includeItemTypes");
      const items = [
        { Id: "s-1", Type: "Series", ProviderIds: { Tmdb: "603" } },
        { Id: "m-1", Type: "Movie", ProviderIds: { Tmdb: "603" } },
      ];
      return [
        200,
        { Items: items.filter((item) => types.includes(item.Type)) },
      ];
    });

    await expect(
      findLibraryItem({
        api,
        userId: "user-1",
        link: { provider: "tmdb", id: "603", mediaType: "movie" },
      }),
    ).resolves.toEqual({
      kind: "hit",
      item: { Id: "m-1", Type: "Movie" },
      requests: 1,
    });
    // Even when a server answers outside the filter, the type decides.
    api.mock.reset();
    api.mock.onGet(ITEMS).reply(200, {
      Items: [{ Id: "s-1", Type: "Series", ProviderIds: { Tmdb: "603" } }],
    });
    await expect(
      findLibraryItem({
        api,
        userId: "user-1",
        link: { provider: "tmdb", id: "603", mediaType: "movie" },
      }),
    ).resolves.toMatchObject({ kind: "miss" });
  });

  test("matches the TMDB id exactly", async () => {
    const api = makeApi({
      Items: [
        { Id: "m-1", Type: "Movie", ProviderIds: { Tmdb: "6030" } },
        { Id: "m-2", Type: "Movie", ProviderIds: { Tmdb: " 603 " } },
      ],
    });

    await expect(
      findLibraryItem({
        api,
        userId: "user-1",
        link: { provider: "tmdb", id: "603", mediaType: "movie" },
      }),
    ).resolves.toMatchObject({ kind: "hit", item: { Id: "m-2" } });
  });
});
