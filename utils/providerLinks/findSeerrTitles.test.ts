import { makeSeerrApi, type SeerrReply } from "@/test-utils/seerr";
import { findSeerrTitles } from "./findSeerrTitles";

const MOVIE = { id: 603, mediaType: "movie", title: "The Matrix" };
const SERIES = { id: 1396, mediaType: "tv", name: "Breaking Bad" };
const PERSON = { id: 6384, mediaType: "person", name: "Keanu Reeves" };

const answering = (results: unknown[], asked: string[] = []): SeerrReply => {
  return ({ url }) => {
    asked.push(url ?? "");
    return url?.startsWith("/api/v1/search?")
      ? { data: { page: 1, totalPages: 1, totalResults: 1, results } }
      : undefined;
  };
};

describe("findSeerrTitles", () => {
  // Seerr's provider search: `imdb:` and `tvdb:` prefixes, lower case, look
  // the id up on TMDB instead of searching titles.
  test.each([
    [{ provider: "imdb", id: "tt0133093" }, "query=imdb%3Att0133093&page=1"],
    [{ provider: "tvdb", id: "81189" }, "query=tvdb%3A81189&page=1"],
  ] as const)(
    "asks Seerr for %j by its provider prefix",
    async (link, query) => {
      const asked: string[] = [];
      const api = makeSeerrApi(answering([MOVIE], asked));

      await findSeerrTitles({ seerrApi: api, link });

      expect(asked).toEqual([`/api/v1/search?${query}`]);
    },
  );

  test("keeps the movies and series, each once, and drops people", async () => {
    const api = makeSeerrApi(answering([MOVIE, PERSON, SERIES, MOVIE]));

    const titles = await findSeerrTitles({
      seerrApi: api,
      link: { provider: "imdb", id: "tt0133093" },
    });

    expect(titles.map(({ id, mediaType }) => [mediaType, id])).toEqual([
      ["movie", 603],
      ["tv", 1396],
    ]);
  });

  // The same number names a movie and a series on TMDB: two titles.
  test("keeps a movie and a series that share a TMDB id apart", async () => {
    const api = makeSeerrApi(
      answering([MOVIE, { id: 603, mediaType: "tv", name: "Other" }]),
    );

    const titles = await findSeerrTitles({
      seerrApi: api,
      link: { provider: "imdb", id: "tt0133093" },
    });

    expect(titles).toHaveLength(2);
  });

  // A TVDB link names a series, as in the library lookup.
  test("keeps only series for a TVDB link", async () => {
    const api = makeSeerrApi(answering([MOVIE, SERIES]));

    const titles = await findSeerrTitles({
      seerrApi: api,
      link: { provider: "tvdb", id: "81189" },
    });

    expect(titles.map(({ id }) => id)).toEqual([1396]);
  });

  test("answers nothing when Seerr knows no title", async () => {
    const api = makeSeerrApi(answering([PERSON]));

    await expect(
      findSeerrTitles({
        seerrApi: api,
        link: { provider: "imdb", id: "tt0133093" },
      }),
    ).resolves.toEqual([]);
  });

  test("fails when Seerr does", async () => {
    const api = makeSeerrApi(() => ({ status: 500 }));

    await expect(
      findSeerrTitles({
        seerrApi: api,
        link: { provider: "imdb", id: "tt0133093" },
      }),
    ).rejects.toThrow();
  });

  test("sends nothing once aborted", async () => {
    const asked: string[] = [];
    const api = makeSeerrApi(answering([MOVIE], asked));
    const controller = new AbortController();
    controller.abort();

    await expect(
      findSeerrTitles({
        seerrApi: api,
        link: { provider: "imdb", id: "tt0133093" },
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    expect(asked).toEqual([]);
  });
});
