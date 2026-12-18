import { parseProviderLink } from "./parse";

describe("parseProviderLink", () => {
  test.each([
    [["imdb", "tt0133093"], { provider: "imdb", id: "tt0133093" }],
    // An IMDb series id has the same shape as a movie's.
    [["imdb", "tt0903747"], { provider: "imdb", id: "tt0903747" }],
    // IMDb ids grew an eighth digit in 2017.
    [["imdb", "tt10872600"], { provider: "imdb", id: "tt10872600" }],
    [["tvdb", "121361"], { provider: "tvdb", id: "121361" }],
    [["tvdb", "0121361"], { provider: "tvdb", id: "121361" }],
    [["tvdb", "1"], { provider: "tvdb", id: "1" }],
  ])("reads %j", (segments, expected) => {
    expect(parseProviderLink(segments)).toEqual(expected);
  });

  // Links get typed by hand and pass through apps that change case.
  test("ignores the case of the provider and of the IMDb prefix", () => {
    expect(parseProviderLink(["IMDb", "TT0133093"])).toEqual({
      provider: "imdb",
      id: "tt0133093",
    });
    expect(parseProviderLink(["TVDB", "121361"])).toEqual({
      provider: "tvdb",
      id: "121361",
    });
  });

  test.each([
    [undefined],
    [[]],
    [["imdb"]],
    [["imdb", ""]],
    [["imdb", "0133093"]],
    [["imdb", "tt133"]],
    [["imdb", "tt0133093x"]],
    [["imdb", "nm0000206"]],
    [["imdb", "tt0133093", "extra"]],
    [["tvdb", "0"]],
    [["tvdb", "000"]],
    [["tvdb", "-5"]],
    [["tvdb", "12.5"]],
    [["tvdb", "tt0133093"]],
    [["tvdb", "99999999999"]],
    [["tmdb", "603"]],
    [["imdb,tvdb", "121361"]],
  ])("refuses %j", (segments) => {
    expect(parseProviderLink(segments)).toBeNull();
  });

  // Expo Router hands a catch-all a string when the link has one segment.
  test("refuses a single segment given as a string", () => {
    expect(parseProviderLink("imdb")).toBeNull();
  });
});
