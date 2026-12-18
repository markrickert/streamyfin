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
    SortName: String(from + index),
    Name: String(from + index),
    ProviderIds: { Imdb: `tt${String(from + index).padStart(7, "0")}` },
  }));

describe("findLibraryItem", () => {
  test.each([
    { provider: "imdb", id: "tt0000001" },
    { provider: "tmdb", id: "603", mediaType: "movie" },
  ] as const)(
    "continues past short pages and picks a stable copy for %j",
    async (link) => {
      const api = makeApi();
      const match = {
        ...page(1, 1)[0],
        ProviderIds: { Imdb: "tt0000001", Tmdb: "603" },
      };
      const catalog = [
        ...page(0, 1),
        { ...match, Id: "z" },
        { ...match, Id: "a" },
        { ...match, Name: "Other", Id: "0" },
      ];
      api.mock
        .onGet(ITEMS)
        .reply((config) => [
          200,
          { Items: catalog.slice(startOf(config), startOf(config) + 1) },
        ]);
      await expect(
        findLibraryItem({ api, userId: "user-1", link, pageSize: 3 }),
      ).resolves.toMatchObject({ kind: "hit", item: { Id: "a" } });
      expect(api.mock.history.get.map(startOf)).toEqual([0, 1, 2, 3]);
    },
  );

  test("rejects non-string ids that cannot identify repeated rows", async () => {
    const api = makeApi();
    api.mock
      .onGet(ITEMS)
      .replyOnce(200, { Items: [{ ...page(0, 1)[0], Id: {} }] });
    api.mock.onGet(ITEMS).reply(200, { Items: [] });
    await expect(
      findLibraryItem({
        api,
        userId: "user-1",
        link: { provider: "imdb", id: "tt0133093" },
      }),
    ).rejects.toThrow();
  });

  test("rejects a server repeating a page", async () => {
    const api = makeApi({ Items: page(0, 1) });
    await expect(
      findLibraryItem({
        api,
        userId: "user-1",
        link: { provider: "imdb", id: "tt0133093" },
      }),
    ).rejects.toThrow();
    expect(api.mock.history.get).toHaveLength(2);
  });

  // The benchmark reads these counts: a miss costs one request per page,
  // plus the empty one that ends it.
  test("reads every page before a miss, and counts what it read", async () => {
    const api = makeApi();
    api.mock.onGet(ITEMS).reply((config) => {
      const start = startOf(config);
      return [200, { Items: page(0, 7).slice(start, start + 3) }];
    });

    const result = await findLibraryItem({
      api,
      userId: "user-1",
      link: { provider: "imdb", id: "tt0133093" },
      pageSize: 3,
    });

    expect(result).toEqual({ kind: "miss", requests: 4, scanned: 7 });
    expect(api.mock.history.get.map(startOf)).toEqual([0, 3, 6, 7]);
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

  test("returns an early hit without asking for another page", async () => {
    const api = makeApi();
    const items = page(0, 3);
    api.mock.onGet(ITEMS).replyOnce(200, { Items: items });
    api.mock.onGet(ITEMS).reply(500);
    const result = await findLibraryItem({
      api,
      userId: "user-1",
      link: { provider: "imdb", id: "tt0000001" },
      pageSize: 3,
    });
    expect(result).toEqual({
      kind: "hit",
      item: { Id: "m-1", Type: "Movie" },
      requests: 1,
    });
    expect(api.mock.history.get).toHaveLength(1);
  });

  test.each([
    ["z", "a"],
    ["a", "z"],
  ])(
    "chooses the same tied copy across pages in order %s, %s",
    async (first, second) => {
      const api = makeApi();
      const match = page(1, 1)[0];
      api.mock
        .onGet(ITEMS)
        .replyOnce(200, { Items: [...page(0, 1), { ...match, Id: first }] });
      api.mock.onGet(ITEMS).replyOnce(200, {
        Items: [
          { ...match, Id: second },
          { ...match, Id: "0", SortName: "2" },
        ],
      });
      api.mock.onGet(ITEMS).reply(500);
      const result = await findLibraryItem({
        api,
        userId: "user-1",
        link: { provider: "imdb", id: "tt0000001" },
        pageSize: 2,
      });
      expect(result).toEqual({
        kind: "hit",
        item: { Id: "a", Type: "Movie" },
        requests: 2,
      });
      expect(api.mock.history.get.map(startOf)).toEqual([0, 2]);
    },
  );

  test("breaks ties on the first matching page when sort metadata is missing", async () => {
    const api = makeApi();
    const match = { ...page(1, 1)[0], SortName: undefined };
    api.mock.onGet(ITEMS).replyOnce(200, {
      Items: [
        { ...match, Id: "z" },
        { ...match, Id: "a" },
      ],
    });
    api.mock.onGet(ITEMS).reply(500);
    const result = await findLibraryItem({
      api,
      userId: "user-1",
      link: { provider: "imdb", id: "tt0000001" },
      pageSize: 2,
    });
    expect(result).toEqual({
      kind: "hit",
      item: { Id: "a", Type: "Movie" },
      requests: 1,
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
    expect(query.getAll("fields")).toEqual(["ProviderIds", "SortName"]);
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
        {
          Items: items
            .filter((item) => types.includes(item.Type))
            .slice(startOf(config)),
        },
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
    api.mock.onGet(ITEMS).replyOnce(200, {
      Items: [{ Id: "s-1", Type: "Series", ProviderIds: { Tmdb: "603" } }],
    });
    api.mock.onGet(ITEMS).reply(200, { Items: [] });
    await expect(
      findLibraryItem({
        api,
        userId: "user-1",
        link: { provider: "tmdb", id: "603", mediaType: "movie" },
      }),
    ).resolves.toMatchObject({ kind: "miss" });
  });

  test("matches the TMDB id exactly", async () => {
    const api = makeApi();
    api.mock.onGet(ITEMS).replyOnce(200, {
      Items: [
        { Id: "m-1", Type: "Movie", ProviderIds: { Tmdb: "6030" } },
        { Id: "m-2", Type: "Movie", ProviderIds: { Tmdb: " 603 " } },
      ],
    });
    api.mock.onGet(ITEMS).reply(200, { Items: [] });

    await expect(
      findLibraryItem({
        api,
        userId: "user-1",
        link: { provider: "tmdb", id: "603", mediaType: "movie" },
      }),
    ).resolves.toMatchObject({ kind: "hit", item: { Id: "m-2" } });
  });
});
