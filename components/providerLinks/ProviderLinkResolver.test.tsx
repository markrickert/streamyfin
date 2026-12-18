// Spec for app/(auth)/(tabs)/(home,libraries,search,more,tv-favorites,tv-watchlists)/open/[...link].tsx.
// The SDK's requests run for real against an axios double: what the server
// answers for the user is the only thing a scenario decides.
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import { createStore, Provider } from "jotai";
import { PROVIDER_LINK_LOOKUP_REQUEST_TIMEOUT } from "@/constants/ProviderLinks";
import type { SeerrApi } from "@/hooks/useSeerr";
import { makeApi } from "@/test-utils/jellyfinApi";
import { QueryWrapper } from "@/test-utils/queryWrapper";
import { stubReactNative } from "@/test-utils/reactNative";
import {
  makeSeerrApi,
  type SeerrReply,
  seerrSearchPage,
} from "@/test-utils/seerr";
import { appRouter } from "@/test-utils/stubModules";
import { ProviderLinkResolver } from "./ProviderLinkResolver";

jest.mock(
  "@/hooks/useAppRouter",
  () => jest.requireActual("@/test-utils/stubModules").appRouterModule,
);
jest.mock(
  "react-native-reanimated",
  () => jest.requireActual("@/test-utils/reanimated").reanimatedModule,
);
jest.mock("@/providers/JellyfinProvider", () =>
  jest.requireActual("@/test-utils/jellyfinProvider").makeJellyfinAtomsModule(),
);
// The Seerr session the app holds: none until a scenario signs in. Its client
// is real, over an HTTP double.
let mockSeerr: SeerrApi | undefined;
jest.mock("@/hooks/useSeerr", () => ({
  ...jest.requireActual("@/hooks/useSeerr"),
  useSeerrSession: () => ({ client: mockSeerr }),
}));

const { apiAtom, userAtom } = jest.requireMock(
  "@/providers/JellyfinProvider",
) as typeof import("@/test-utils/jellyfinProvider").jellyfinProviderModule;

const HOME = "/(auth)/(tabs)/(home)";
const ITEMS = /\/Items(\?|$)/;

type Item = {
  Id: string;
  Type: string;
  ProviderIds?: Record<string, string>;
  /** The users whose libraries hold it; everyone's when absent. */
  visibleTo?: string[];
};

const movie = (id: string, imdb: string): Item => ({
  Id: id,
  Type: "Movie",
  ProviderIds: { Imdb: imdb, Tmdb: "603" },
});
const series = (id: string, ids: Record<string, string>): Item => ({
  Id: id,
  Type: "Series",
  ProviderIds: ids,
});

let api: ReturnType<typeof makeApi>;

/** The query a request was sent with: the SDK writes it into the URL. */
const queryOf = (config: { url?: string }) =>
  new URL(config.url ?? "", "https://jellyfin.example.com").searchParams;
const pageOf = (config: { url?: string }) => {
  const query = queryOf(config);
  return {
    startIndex: Number(query.get("startIndex") ?? 0),
    limit: Number(query.get("limit")),
    types: query.getAll("includeItemTypes"),
    userId: query.get("userId"),
    // The provider whose presence the request filters on.
    has: (["Imdb", "Tvdb", "Tmdb"] as const).find(
      (provider) => query.get(`has${provider}Id`) === "true",
    ),
  };
};
/** Whether a request is the TMDB check after Seerr named the title. */
const isTmdbCheck = (config: { url?: string }) => pageOf(config).has === "Tmdb";

/** Answers the lookup's pages from a catalog, as the server would. */
const serveCatalog = (catalog: Item[]) => serveCatalogOn(api, catalog);
function serveCatalogOn(server: ReturnType<typeof makeApi>, catalog: Item[]) {
  server.mock.onGet(ITEMS).reply((config) => {
    const { startIndex, limit, types, userId, has } = pageOf(config);
    const visible = catalog
      .filter((item) => types.includes(item.Type))
      .filter((item) => !has || item.ProviderIds?.[has])
      .filter((item) => !item.visibleTo || item.visibleTo.includes(userId!))
      .map(({ visibleTo: _, ...item }) => item);
    return [
      200,
      {
        Items: visible.slice(startIndex, startIndex + limit),
        StartIndex: startIndex,
      },
    ];
  });
}

const USER = { Id: "user-1", ServerId: "server-1" };

const sessionStore = () => {
  const store = createStore();
  store.set(apiAtom, api as never);
  store.set(userAtom, USER as never);
  return store;
};

const renderResolver = async (
  link: string[] | string | undefined,
  store = sessionStore(),
) =>
  render(
    <Provider store={store}>
      <QueryWrapper>
        <ProviderLinkResolver link={link} pageSize={2} />
      </QueryWrapper>
    </Provider>,
  );

/** A reply the spec answers later, as a slow server would. */
const held = () => {
  let answer: (reply: [number, unknown]) => void = () => {};
  const reply = () =>
    new Promise<[number, unknown]>((resolve) => {
      answer = resolve;
    });
  return { reply, answer: (value: [number, unknown]) => answer(value) };
};

beforeEach(() => {
  api = makeApi();
  mockSeerr = undefined;
});

describe("a link to a title in the library", () => {
  test("opens the movie page for an IMDb movie link", async () => {
    const requests = configureSeerr(() => ({ status: 500 }));
    serveCatalog([movie("m-1", "tt0000001"), movie("m-2", "tt0133093")]);

    await renderResolver(["imdb", "tt0133093"]);

    await waitFor(() =>
      expect(appRouter.replace).toHaveBeenCalledWith(
        `${HOME}/items/page?id=m-2`,
      ),
    );
    expect(requests).not.toHaveBeenCalled();
  });

  test("opens the series page for an IMDb series link", async () => {
    serveCatalog([series("s-1", { Imdb: "tt0903747", Tvdb: "81189" })]);

    await renderResolver(["imdb", "tt0903747"]);

    await waitFor(() =>
      expect(appRouter.replace).toHaveBeenCalledWith(`${HOME}/series/s-1`),
    );
  });

  test("opens the series page for a TVDB link, past the first pages", async () => {
    serveCatalog([
      series("s-1", { Tvdb: "1" }),
      series("s-2", { Tvdb: "2" }),
      series("s-3", { Tvdb: "3" }),
      series("s-4", { Tvdb: "00121361" }),
    ]);

    await renderResolver(["tvdb", "121361"]);

    await waitFor(() =>
      expect(appRouter.replace).toHaveBeenCalledWith(`${HOME}/series/s-4`),
    );
  });

  // A TVDB link names a series: a movie with the same number is not it.
  test("asks only for series for a TVDB link", async () => {
    serveCatalog([series("s-1", { Tvdb: "121361" })]);

    await renderResolver(["tvdb", "121361"]);

    await waitFor(() => expect(appRouter.replace).toHaveBeenCalled());
    const query = queryOf(api.mock.history.get[0]);
    expect(query.getAll("fields")).toEqual(["ProviderIds", "SortName"]);
    expect(Object.fromEntries(query)).toEqual(
      expect.objectContaining({
        userId: "user-1",
        recursive: "true",
        includeItemTypes: "Series",
        hasTvdbId: "true",
        enableImages: "false",
        enableUserData: "false",
      }),
    );
  });

  // The ids only start alike: equality, not a prefix or a search, decides.
  test("matches the id exactly", async () => {
    serveCatalog([movie("m-1", "tt01330930"), movie("m-2", "tt0133093")]);

    await renderResolver(["imdb", "tt0133093"]);

    await waitFor(() =>
      expect(appRouter.replace).toHaveBeenCalledWith(
        `${HOME}/items/page?id=m-2`,
      ),
    );
  });

  test("opens the same copy every time when two libraries hold the title", async () => {
    serveCatalog([movie("m-b", "tt0133093"), movie("m-a", "tt0133093")]);

    await renderResolver(["imdb", "tt0133093"]);
    await waitFor(() => expect(appRouter.replace).toHaveBeenCalledTimes(1));
    await renderResolver(["imdb", "tt0133093"]);
    await waitFor(() => expect(appRouter.replace).toHaveBeenCalledTimes(2));

    expect(appRouter.replace.mock.calls).toEqual([
      [`${HOME}/items/page?id=m-a`],
      [`${HOME}/items/page?id=m-a`],
    ]);
  });
});

describe("a link to a title the user cannot see", () => {
  // The server answers for the user's own libraries: a title in a library
  // the account may not open is simply not in the answer.
  test("offers Seerr settings only after reading every page", async () => {
    serveCatalog([
      movie("m-1", "tt0000001"),
      movie("m-2", "tt0000002"),
      movie("m-3", "tt0000003"),
    ]);

    await renderResolver(["imdb", "tt0133093"]);

    expect(
      await screen.findByText("provider_links.seerr_not_set_up"),
    ).toBeTruthy();
    expect(api.mock.history.get).toHaveLength(3);
    expect(appRouter.replace).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("provider_links.seerr_settings"));
    expect(appRouter.replace).toHaveBeenCalledWith(`${HOME}/seerr/settings`);
  });

  test("goes Home from the miss", async () => {
    serveCatalog([]);
    await renderResolver(["imdb", "tt0133093"]);

    await fireEvent.press(await screen.findByText("provider_links.go_home"));

    expect(appRouter.replace).toHaveBeenCalledWith(HOME);
  });
});

describe("a lookup that fails", () => {
  test("leaves the outcome unknown when a later page fails, and retries", async () => {
    let failing = true;
    const catalog = [
      movie("m-1", "tt0000001"),
      movie("m-2", "tt0000002"),
      movie("m-3", "tt0133093"),
    ];
    api.mock.onGet(ITEMS).reply((config) => {
      const { startIndex } = pageOf(config);
      if (startIndex > 0 && failing) return [500];
      return [200, { Items: catalog.slice(startIndex, startIndex + 2) }];
    });

    await renderResolver(["imdb", "tt0133093"]);

    expect(
      await screen.findByText("provider_links.lookup_failed"),
    ).toBeTruthy();
    expect(screen.queryByText("provider_links.seerr_not_set_up")).toBeNull();
    expect(appRouter.replace).not.toHaveBeenCalled();

    failing = false;
    await fireEvent.press(screen.getByText("provider_links.retry"));

    await waitFor(() =>
      expect(appRouter.replace).toHaveBeenCalledWith(
        `${HOME}/items/page?id=m-3`,
      ),
    );
  });

  test("offers Retry when the server cannot be reached", async () => {
    api.mock.onGet(ITEMS).networkError();

    await renderResolver(["tvdb", "121361"]);

    expect(await screen.findByText("provider_links.retry")).toBeTruthy();
  });
});

describe("a lookup the server never answers", () => {
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  // The SDK's client has no timeout of its own: a request is held until the
  // server answers. This double never does, and gives up only when the
  // request's own timeout runs out, as axios does on a device.
  test("fails once a page passes its timeout, and offers Retry", async () => {
    jest.useFakeTimers();
    let timeouts: (number | undefined)[] = [];
    api.mock.onGet(ITEMS).reply(
      (config) =>
        new Promise((_resolve, reject) => {
          timeouts = [...timeouts, config.timeout];
          if (!config.timeout) return;
          setTimeout(
            () =>
              reject(
                Object.assign(
                  new Error(`timeout of ${config.timeout}ms exceeded`),
                  {
                    code: "ECONNABORTED",
                    config,
                    isAxiosError: true,
                  },
                ),
              ),
            config.timeout,
          );
        }),
    );

    await renderResolver(["imdb", "tt0133093"]);
    expect(screen.getByText("provider_links.looking")).toBeTruthy();

    await act(async () => {
      jest.advanceTimersByTime(PROVIDER_LINK_LOOKUP_REQUEST_TIMEOUT - 1);
    });
    expect(screen.queryByText("provider_links.retry")).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(1);
    });

    expect(screen.getByText("provider_links.lookup_failed")).toBeTruthy();
    expect(screen.getByText("provider_links.retry")).toBeTruthy();
    expect(timeouts).toEqual([PROVIDER_LINK_LOOKUP_REQUEST_TIMEOUT]);
    expect(appRouter.replace).not.toHaveBeenCalled();
  });
});

describe("a slow lookup", () => {
  test("can be left, and opens nothing once left", async () => {
    let answer: (value: [number, unknown]) => void = () => {};
    api.mock
      .onGet(ITEMS)
      .reply(() => new Promise((resolve) => (answer = resolve)));

    const view = await renderResolver(["imdb", "tt0133093"]);
    expect(await screen.findByText("provider_links.looking")).toBeTruthy();
    await waitFor(() => expect(api.mock.history.get).toHaveLength(1));

    await fireEvent.press(screen.getByText("common.cancel"));
    expect(appRouter.back).toHaveBeenCalled();
    await view.unmount();
    await act(async () => {
      answer([200, { Items: [movie("m-1", "tt0133093")] }]);
    });

    expect(appRouter.replace).not.toHaveBeenCalled();
    expect(api.mock.history.get[0].signal?.aborted).toBe(true);
  });
});

describe("a malformed link", () => {
  test.each([
    [["imdb", "0133093"]],
    [["tvdb", "0"]],
    [["tmdb", "603"]],
    [["imdb"]],
    ["imdb"],
    [["imdb", "tt0133093", "extra"]],
    // What the native intent turns a bare streamyfin://open into.
    [["invalid"]],
  ])("says %j is not a valid link without asking the server", async (link) => {
    api.mock.onAny().reply(500);

    await renderResolver(link);

    expect(await screen.findByText("provider_links.invalid")).toBeTruthy();
    expect(api.mock.history.get).toHaveLength(0);
    expect(appRouter.replace).not.toHaveBeenCalled();
  });
});

describe("a session change during a lookup", () => {
  test.each([
    ["another account", { Id: "user-2", ServerId: "server-1" }],
    ["another server", { Id: "user-1", ServerId: "server-2" }],
  ])(
    "to %s cancels it, and its late answer opens nothing",
    async (_case, next) => {
      const reply = held();
      api.mock.onGet(ITEMS).reply(reply.reply);
      const nextApi = makeApi();
      serveCatalogOn(nextApi, [movie("m-9", "tt0133093")]);
      const store = sessionStore();
      await renderResolver(["imdb", "tt0133093"], store);
      await waitFor(() => expect(api.mock.history.get).toHaveLength(1));

      await act(async () => {
        store.set(apiAtom, nextApi as never);
        store.set(userAtom, next as never);
      });
      await act(async () => {
        reply.answer([200, { Items: [movie("m-1", "tt0133093")] }]);
      });

      expect(
        await screen.findByText("provider_links.session_changed"),
      ).toBeTruthy();
      expect(api.mock.history.get[0].signal?.aborted).toBe(true);
      expect(nextApi.mock.history.get).toHaveLength(0);
      expect(appRouter.replace).not.toHaveBeenCalled();

      // Asked to, it looks the title up again, in the session now active.
      await fireEvent.press(screen.getByText("provider_links.retry"));
      await waitFor(() =>
        expect(appRouter.replace).toHaveBeenCalledWith(
          `${HOME}/items/page?id=m-9`,
        ),
      );
      expect(
        new URL(
          nextApi.mock.history.get[0].url ?? "",
          "https://x",
        ).searchParams.get("userId"),
      ).toBe(next.Id);
    },
  );

  // The same account on the same server, reached at another address (home
  // network, the address migration): the lookup starts over there.
  test("looks again when only the server's address changed", async () => {
    const reply = held();
    api.mock.onGet(ITEMS).reply(reply.reply);
    const movedApi = makeApi();
    serveCatalogOn(movedApi, [movie("m-1", "tt0133093")]);
    const store = sessionStore();
    await renderResolver(["imdb", "tt0133093"], store);
    await waitFor(() => expect(api.mock.history.get).toHaveLength(1));

    await act(async () => {
      store.set(apiAtom, movedApi as never);
      store.set(userAtom, { ...USER, Name: "refreshed" } as never);
    });

    await waitFor(() =>
      expect(appRouter.replace).toHaveBeenCalledWith(
        `${HOME}/items/page?id=m-1`,
      ),
    );
    expect(api.mock.history.get[0].signal?.aborted).toBe(true);
    expect(screen.queryByText("provider_links.session_changed")).toBeNull();
  });
});

describe("a newer link", () => {
  test("ends the lookup of an older one, whose late answer opens nothing", async () => {
    const imdb = held();
    api.mock.onGet(ITEMS).reply((config) =>
      pageOf(config).types.includes("Movie")
        ? imdb.reply()
        : [
            200,
            {
              Items: pageOf(config).startIndex
                ? []
                : [series("s-1", { Tvdb: "121361" })],
            },
          ],
    );
    const store = sessionStore();
    await renderResolver(["imdb", "tt0133093"], store);
    await waitFor(() => expect(api.mock.history.get).toHaveLength(1));

    await renderResolver(["tvdb", "121361"], store);
    await waitFor(() =>
      expect(appRouter.replace).toHaveBeenCalledWith(`${HOME}/series/s-1`),
    );
    expect(api.mock.history.get[0].signal?.aborted).toBe(true);

    await act(async () => {
      imdb.answer([200, { Items: [movie("m-1", "tt0133093")] }]);
    });
    expect(appRouter.replace.mock.calls).toEqual([[`${HOME}/series/s-1`]]);
  });

  test("cancels an older lookup even when malformed", async () => {
    serveCatalog([movie("m-1", "tt0133093")]);
    const store = sessionStore();
    const reply = held();
    api.mock.reset();
    api.mock.onGet(ITEMS).reply(reply.reply);
    await renderResolver(["imdb", "tt0133093"], store);
    await waitFor(() => expect(api.mock.history.get).toHaveLength(1));

    await renderResolver(["imdb", "nm0000206"], store);
    await act(async () => {
      reply.answer([200, { Items: [movie("m-1", "tt0133093")] }]);
    });

    expect(appRouter.replace).not.toHaveBeenCalled();
    expect(api.mock.history.get[0].signal?.aborted).toBe(true);
  });
});
const matrix = { id: 603, mediaType: "movie", title: "The Matrix" };
const show = { id: 1396, mediaType: "tv", name: "Breaking Bad" };
function configureSeerr(reply: SeerrReply) {
  const requests = jest.fn(reply);
  mockSeerr = makeSeerrApi(requests);
  return requests;
}

test("opens the accessible TMDB match after a TVDB miss", async () => {
  serveCatalog([
    series("wrong", { Tmdb: "13960" }),
    series("right", { Tmdb: "1396" }),
  ]);
  const requests = configureSeerr(() => ({
    data: seerrSearchPage([show, show]),
  }));
  await renderResolver(["tvdb", "81189"]);
  await waitFor(() =>
    expect(appRouter.replace).toHaveBeenCalledWith(`${HOME}/series/right`),
  );
  expect(requests).toHaveBeenCalledWith(
    expect.objectContaining({
      method: "get",
      url: "/api/v1/search?query=tvdb%3A81189&page=1",
    }),
  );
});

test("opens only Seerr movie detail when the movie is hidden and a series shares its TMDB id", async () => {
  serveCatalog([
    { ...movie("hidden", "tt0133093"), visibleTo: ["other"] },
    series("wrong", { Tmdb: "603" }),
  ]);
  const requests = configureSeerr(() => ({
    data: seerrSearchPage([{ ...matrix, autoRequest: "true" }]),
  }));
  await renderResolver(["imdb", "tt0133093"]);
  await waitFor(() =>
    expect(appRouter.replace).toHaveBeenCalledWith(
      `${HOME}/seerr/page?id=603&mediaType=movie`,
    ),
  );
  expect(requests).toHaveBeenCalledTimes(1);
  expect(requests).toHaveBeenCalledWith(
    expect.objectContaining({
      method: "get",
      url: "/api/v1/search?query=imdb%3Att0133093&page=1",
    }),
  );
  expect(api.mock.history.get.map((config) => pageOf(config).has)).toEqual([
    "Imdb",
    "Tmdb",
  ]);
});

test.each([
  [[], "provider_links.not_found"],

  [[matrix, show], "provider_links.multiple_matches"],
] as const)("does not choose a title from %j", async (results, message) => {
  serveCatalog([]);
  configureSeerr(() => ({ data: seerrSearchPage(results) }));
  await renderResolver(["imdb", "tt0133093"]);
  expect(await screen.findByText(message)).toBeTruthy();
  expect(api.mock.history.get).toHaveLength(1);
  expect(appRouter.replace).not.toHaveBeenCalled();
});

test.each(["Seerr", "TMDB check", "incomplete library page"])(
  "Retry after a failed %s starts with Jellyfin",
  async (stage) => {
    let failing = true;
    api.mock.onGet(ITEMS).reply((config) => {
      if (failing && stage === "incomplete library page") return [200, {}];
      if (failing && stage === "TMDB check" && isTmdbCheck(config))
        return [503];
      return [200, { Items: [] }];
    });
    const requests = configureSeerr(() =>
      failing && stage === "Seerr"
        ? { status: 503 }
        : { data: seerrSearchPage([matrix]) },
    );
    await renderResolver(["imdb", "tt0133093"]);
    expect(
      await screen.findByText(
        stage === "Seerr"
          ? "provider_links.seerr_failed"
          : "provider_links.lookup_failed",
      ),
    ).toBeTruthy();
    if (stage === "incomplete library page")
      expect(requests).not.toHaveBeenCalled();
    expect(appRouter.replace).not.toHaveBeenCalled();
    failing = false;
    await fireEvent.press(screen.getByText("provider_links.retry"));
    await waitFor(() =>
      expect(appRouter.replace).toHaveBeenCalledWith(
        `${HOME}/seerr/page?id=603&mediaType=movie`,
      ),
    );
    expect(
      api.mock.history.get.slice(-2).map((config) => pageOf(config).has),
    ).toEqual(["Imdb", "Tmdb"]);
  },
);
test.each(["Seerr", "TMDB check"])(
  "Cancel aborts the pending %s before Back finishes",
  async (stage) => {
    const slow = held();
    let signal: AbortSignal | undefined;
    api.mock.onGet(ITEMS).reply((config) => {
      if (!isTmdbCheck(config)) return [200, { Items: [] }];
      signal = config.signal as AbortSignal;
      return slow.reply();
    });
    configureSeerr(async (request) => {
      if (stage === "Seerr") {
        signal = request.signal;
        await slow.reply();
      }
      return { data: seerrSearchPage([matrix]) };
    });
    await renderResolver(["imdb", "tt0133093"]);
    await waitFor(() => expect(signal).toBeDefined());
    await fireEvent.press(screen.getByText("common.cancel"));
    expect(appRouter.back).toHaveBeenCalled();
    await act(async () => slow.answer([200, { Items: [] }]));
    expect(signal?.aborted).toBe(true);
    expect(api.mock.history.get).toHaveLength(stage === "Seerr" ? 1 : 2);
    expect(appRouter.replace).not.toHaveBeenCalled();
    expect(screen.queryByText("provider_links.retry")).toBeNull();
  },
);
test.each([
  {},
  { results: [] },
  { page: 1, totalPages: 1, totalResults: 1, results: [{}] },
  {
    page: 1,
    totalPages: 1,
    totalResults: 1,
    results: [{ id: 0, mediaType: "movie" }],
  },
  {
    page: 1,
    totalPages: 1,
    totalResults: 2,
    results: [matrix, { ...show, id: "1" }],
  },
])("offers Retry for malformed Seerr data %j", async (data) => {
  serveCatalog([]);
  configureSeerr(() => ({ data }));
  await renderResolver(["imdb", "tt0133093"]);
  expect(await screen.findByText("provider_links.seerr_failed")).toBeTruthy();
  expect(screen.getByText("provider_links.retry")).toBeTruthy();
});

test("shows distinct choices after a miss without another library scan", async () => {
  serveCatalog([]);
  configureSeerr(() => ({
    data: seerrSearchPage([
      matrix,
      matrix,
      { ...show, id: matrix.id },
      { id: 42, mediaType: "person", name: "Keanu Reeves" },
    ]),
  }));
  await renderResolver(["imdb", "tt0133093"]);
  expect(await screen.findAllByText("The Matrix")).toHaveLength(1);
  expect(screen.getByText("Breaking Bad")).toBeTruthy();
  expect(screen.queryByText("Keanu Reeves")).toBeNull();
  expect(api.mock.history.get).toHaveLength(1);
  expect(appRouter.replace).not.toHaveBeenCalled();
});

test("TV choices focus the first series and open the selected series", async () => {
  stubReactNative({ isTV: true });
  try {
    serveCatalog([]);
    configureSeerr(() => ({
      data: seerrSearchPage([
        show,
        show,
        { ...show, id: 60059, name: "Better Call Saul" },
      ]),
    }));
    await renderResolver(["tvdb", "81189"]);
    // The focusable poster and its caption are siblings on TV.
    const poster = async (title: string) => {
      const caption = await screen.findByText(title);
      return caption.parent?.parent?.children[0] as typeof caption;
    };
    expect(await poster("Breaking Bad")).toHaveProp(
      "hasTVPreferredFocus",
      true,
    );
    await fireEvent.press(await poster("Better Call Saul"));
    await waitFor(() =>
      expect(appRouter.replace).toHaveBeenCalledWith(
        `${HOME}/seerr/page?id=60059&mediaType=tv`,
      ),
    );
  } finally {
    stubReactNative();
  }
});
