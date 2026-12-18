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
