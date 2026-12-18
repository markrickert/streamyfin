// Provider-ID links delivered to a mounted Expo Router, with real navigators:
// where Back goes after the resolver replaced itself with the title's page.
// The route tree mirrors the app's shape (no (auth) layout, the root anchor,
// a tab navigator, stacks per tab, Home's anchor, the shared group, the
// library route, TV settings, a full-screen route, the root link routes); the
// native intent, the route tracker, the auth guard, the resolver screens and
// useAppRouter are the app's own. The session is the api and user atoms, as
// JellyfinProvider sets them, and whether it finished restoring the stored one. Covers app/+native-intent.ts,
// app/(auth)/(tabs)/(home,libraries,search,more,tv-favorites,tv-watchlists)/open/[...link].tsx
// and app/(auth)/linked/open/[...link].tsx.
// Load the shared double before Expo Router installs its animation stub.
import "react-native-reanimated";
import {
  router,
  Stack,
  Tabs,
  useLocalSearchParams,
  useSegments,
} from "expo-router";
import {
  act,
  fireEvent,
  renderRouter,
  screen,
} from "expo-router/testing-library";
import { atom, createStore, Provider, useAtomValue } from "jotai";
import { Text } from "react-native";
import { useProtectedRoute } from "@/hooks/useProtectedRoute";
import { makeApi } from "@/test-utils/jellyfinApi";
import { QueryWrapper } from "@/test-utils/queryWrapper";
import { makeSeerrApi, seerrSearchPage } from "@/test-utils/seerr";
import { useProviderLinkOrigin } from "@/utils/providerLinks/linkRoute";
import { dropProviderLink } from "@/utils/providerLinks/pendingLink";

// The unit config maps expo-router to a stub with no navigators; this spec
// renders real ones.
jest.mock("expo-router", () => jest.requireActual("expo-router/build/index"));
jest.mock(
  "react-native-reanimated",
  () => jest.requireActual("@/test-utils/reanimated").reanimatedModule,
);
jest.mock("@/providers/JellyfinProvider", () =>
  jest.requireActual("@/test-utils/jellyfinProvider").makeJellyfinAtomsModule(),
);

let mockClient: ReturnType<typeof makeSeerrApi> | undefined;
jest.mock("@/hooks/useSeerr", () => ({
  ...jest.requireActual("@/hooks/useSeerr"),
  useSeerrSession: () => ({ client: mockClient }),
}));

const { apiAtom, userAtom } = jest.requireMock(
  "@/providers/JellyfinProvider",
) as typeof import("@/test-utils/jellyfinProvider").jellyfinProviderModule;

const ResolverScreen = jest.requireActual(
  "@/app/(auth)/(tabs)/(home,libraries,search,more,tv-favorites,tv-watchlists)/open/[...link]",
).default;
const RootResolverScreen = jest.requireActual(
  "@/app/(auth)/linked/open/[...link]",
).default;
const nativeIntent = jest.requireActual("@/app/+native-intent");

type UrlListener = (event: { url: string }) => Promise<void> | void;
const urlListeners: UrlListener[] = [];

const ITEMS = /\/Items(\?|$)/;
const IMDB_LINK = "streamyfin://open/imdb/tt0133093";
const TVDB_LINK = "streamyfin://open/tvdb/121361";
const USER = { Id: "user-1", ServerId: "server-1" };

let api: ReturnType<typeof makeApi>;
let launchUrl: string | null = null;

// expo-router's testing library stubs the link listener out and has no launch
// link; both come from here, as the OS would hand them over. Installed once:
// the router keeps the module object it first loaded.
beforeAll(() => {
  const expoLinking = require("expo-linking");
  jest
    .spyOn(expoLinking, "addEventListener")
    .mockImplementation((_type: unknown, listener: unknown) => {
      urlListeners.push(listener as UrlListener);
      return { remove: () => {} } as never;
    });
  jest.spyOn(expoLinking, "getLinkingURL").mockImplementation(() => launchUrl);
});
let store: ReturnType<typeof createStore>;

const Screen = ({ name }: { name: string }) => {
  const params = useLocalSearchParams();
  return (
    <Text>
      {name} {JSON.stringify(params)}
    </Text>
  );
};
const screenOf = (name: string) => () => <Screen name={name} />;

// The app's root layout notes the route on screen for the native intent.
const RouteTracker = () => {
  useProviderLinkOrigin(useSegments());
  return null;
};
// Whether JellyfinProvider finished restoring the stored session.
const restoredAtom = atom(true);
// JellyfinProvider's guard: signed out to the login screen, signed in to Home.
const AuthGuard = () => {
  useProtectedRoute(useAtomValue(userAtom), useAtomValue(restoredAtom));
  return null;
};
const RootLayout = () => (
  <Provider store={store}>
    <QueryWrapper>
      <RouteTracker />
      <AuthGuard />
      <Stack screenOptions={{ headerShown: false }} />
    </QueryWrapper>
  </Provider>
);
const TAB_GROUPS = [
  "(home)",
  "(search)",
  "(libraries)",
  "(more)",
  "(tv-favorites)",
  "(tv-watchlists)",
  "(tv-settings)",
];
// Every tab declared, as app/(auth)/(tabs)/_layout.tsx declares its own.
const TabsLayout = () => (
  <Tabs screenOptions={{ headerShown: false }}>
    {TAB_GROUPS.map((name) => (
      <Tabs.Screen key={name} name={name} />
    ))}
  </Tabs>
);
const TabStack = () => <Stack screenOptions={{ headerShown: false }} />;
const SHARED =
  "(auth)/(tabs)/(home,libraries,search,more,tv-favorites,tv-watchlists)";

const routes = {
  _layout: {
    default: RootLayout,
    unstable_settings: { anchor: "(auth)/(tabs)" },
  },
  "+native-intent": nativeIntent,
  login: screenOf("login"),
  "(auth)/(tabs)/_layout": TabsLayout,
  "(auth)/(tabs)/(home)/_layout": {
    default: TabStack,
    unstable_settings: { anchor: "index" },
  },
  "(auth)/(tabs)/(home)/index": screenOf("home"),
  "(auth)/(tabs)/(search)/_layout": TabStack,
  "(auth)/(tabs)/(search)/index": screenOf("search"),
  "(auth)/(tabs)/(libraries)/_layout": TabStack,
  "(auth)/(tabs)/(libraries)/index": screenOf("libraries"),
  "(auth)/(tabs)/(libraries)/[libraryId]/index": screenOf("library"),
  "(auth)/(tabs)/(more)/_layout": TabStack,
  "(auth)/(tabs)/(more)/index": screenOf("more"),
  "(auth)/(tabs)/(tv-favorites)/_layout": TabStack,
  "(auth)/(tabs)/(tv-favorites)/index": screenOf("tv-favorites"),
  "(auth)/(tabs)/(tv-watchlists)/_layout": TabStack,
  "(auth)/(tabs)/(tv-watchlists)/index": screenOf("tv-watchlists"),
  "(auth)/(tabs)/(tv-settings)/_layout": TabStack,
  "(auth)/(tabs)/(tv-settings)/index": screenOf("tv-settings"),
  [`${SHARED}/seerr/settings`]: screenOf("Seerr settings"),
  "(auth)/linked/(home)/seerr/settings": screenOf("Seerr settings"),
  [`${SHARED}/seerr/page`]: screenOf("seerr"),
  [`${SHARED}/items/page`]: screenOf("item page"),
  [`${SHARED}/series/[id]`]: screenOf("series page"),
  [`${SHARED}/persons/[personId]`]: screenOf("person page"),
  [`${SHARED}/open/[...link]`]: ResolverScreen,
  "(auth)/now-playing": screenOf("now playing"),
  "(auth)/linked/open/[...link]": RootResolverScreen,
  "(auth)/linked/(home)/items/page": screenOf("linked item page"),
  "(auth)/linked/(home)/seerr/page": screenOf("seerr"),
  "(auth)/linked/(home)/series/[id]": screenOf("linked series page"),
};

/** Opens a link in the running app, as the OS delivers it. */
const openLink = async (url: string) => {
  await act(async () => {
    await Promise.all(urlListeners.map((listener) => listener({ url })));
  });
};

/**
 * Starts the app from a link: no location, so Expo Router asks the native
 * side for the launch link (expo-linking on iOS, where Jest runs) and passes
 * it to the native intent, as on a device.
 */
const launchWith = async (url: string) => {
  launchUrl = url;
  await renderRouter({ ...routes }, { initialUrl: null as never });
};

const goBack = async () => {
  await act(async () => {
    router.back();
  });
};

/** Signs in as the login screen does: the api, then the user it returned. */
const signIn = async (
  user: { Id: string; ServerId?: string } = USER,
  session: ReturnType<typeof makeApi> = api,
) => {
  await act(async () => {
    store.set(apiAtom, session as never);
    store.set(userAtom, user as never);
  });
};

/** The user a lookup request asked for. */
const userIdOf = (config: { url?: string }) =>
  new URL(config.url ?? "", "https://jellyfin.example.com").searchParams.get(
    "userId",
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

const MOVIE = { Id: "m-1", Type: "Movie", ProviderIds: { Imdb: "tt0133093" } };
const SERIES = { Id: "s-1", Type: "Series", ProviderIds: { Tvdb: "121361" } };

const navigateTo = async (href: string) => {
  await act(async () => {
    router.navigate(href as never);
  });
};

function serveItems(items: unknown[]) {
  api.mock.onGet(ITEMS).reply((config) => [
    200,
    {
      Items: items.slice(
        Number(
          new URL(
            config.url ?? "",
            "https://jellyfin.example",
          ).searchParams.get("startIndex"),
        ),
      ),
    },
  ]);
}

beforeEach(() => {
  urlListeners.length = 0;
  launchUrl = null;
  mockClient = undefined;
  api = makeApi();
  serveItems([MOVIE]);
  store = createStore();
  store.set(apiAtom, api as never);
  store.set(userAtom, USER as never);
  dropProviderLink();
});

afterEach(() => {
  // renderRouter switches to fake timers and leaves them on.
  jest.useRealTimers();
});

describe("a link opened in the running app", () => {
  test("opens over a page of another tab, and Back returns to that page", async () => {
    await renderRouter({ ...routes }, { initialUrl: "/" });
    await navigateTo("/(auth)/(tabs)/(search)");
    await act(async () => {
      router.push("/(auth)/(tabs)/(search)/persons/p-7" as never);
    });
    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(search)",
      "persons",
      "[personId]",
    ]);

    await openLink(IMDB_LINK);

    expect(await screen.findByText(/^item page/)).toBeTruthy();
    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(search)",
      "items",
      "page",
    ]);
    expect(screen.getByText('item page {"id":"m-1"}')).toBeTruthy();

    await goBack();

    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(search)",
      "persons",
      "[personId]",
    ]);
    expect(screen.getByText(/^person page/)).toBeTruthy();

    // The resolver is gone from the stack: one more Back leaves the page for
    // the tab's root, not for the resolver.
    await goBack();
    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(search)"]);
  });

  test("opens over a page of Home, and Back returns to it", async () => {
    await renderRouter({ ...routes }, { initialUrl: "/" });
    await navigateTo("/(auth)/(tabs)/(home)/series/s-1");

    await openLink(IMDB_LINK);
    expect(await screen.findByText(/^item page/)).toBeTruthy();
    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(home)",
      "items",
      "page",
    ]);

    await goBack();
    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(home)",
      "series",
      "[id]",
    ]);
  });

  // TV settings has no title pages: the title opens over the whole app, and
  // Back returns to the settings screen it interrupted.
  test("opens over TV settings, and Back returns to them", async () => {
    await renderRouter({ ...routes }, { initialUrl: "/" });
    await navigateTo("/(auth)/(tabs)/(tv-settings)");

    await openLink(IMDB_LINK);

    expect(await screen.findByText(/^linked item page/)).toBeTruthy();
    expect(screen.getByText('linked item page {"id":"m-1"}')).toBeTruthy();
    expect(screen).toHaveSegments([
      "(auth)",
      "linked",
      "(home)",
      "items",
      "page",
    ]);

    await goBack();
    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(tv-settings)"]);
    expect(screen.getByText(/^tv-settings/)).toBeTruthy();
    expect(screen.queryByText("provider_links.looking")).toBeNull();
  });

  // A full-screen route over the tabs (the music player, the video player)
  // stays where it was: the title opens over it, and Back returns to it,
  // then to the tab page under it.
  test("opens over a full-screen route, and Back returns to it", async () => {
    api.mock.reset();
    serveItems([SERIES]);
    await renderRouter({ ...routes }, { initialUrl: "/" });
    await navigateTo("/(auth)/(tabs)/(search)/persons/p-7");
    await act(async () => {
      router.push("/(auth)/now-playing" as never);
    });

    await openLink("streamyfin://open/tvdb/121361");

    expect(await screen.findByText(/^linked series page/)).toBeTruthy();
    expect(screen.getByText('linked series page {"id":"s-1"}')).toBeTruthy();

    await goBack();
    expect(screen).toHaveSegments(["(auth)", "now-playing"]);
    expect(screen.getByText(/^now playing/)).toBeTruthy();

    await goBack();
    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(search)",
      "persons",
      "[personId]",
    ]);
  });

  test.each(["seerr/settings", "items/page", "series/123"])(
    "validates open/%s over a player",
    async (path) => {
      await renderRouter({ ...routes }, { initialUrl: "/" });
      await navigateTo("/(auth)/now-playing");
      await openLink(`streamyfin://open/${path}`);
      expect(await screen.findByText("provider_links.invalid")).toBeTruthy();
      expect(api.mock.history.get).toHaveLength(0);
      await goBack();
      expect(screen.getByText(/^now playing /)).toBeTruthy();
    },
  );

  test("says a bare streamyfin://open is not valid over TV settings", async () => {
    const app = await renderRouter({ ...routes }, { initialUrl: "/" });
    await navigateTo("/(auth)/(tabs)/(tv-settings)");

    await openLink("streamyfin://open");

    expect(await screen.findByText("provider_links.invalid")).toBeTruthy();
    expect(api.mock.history.get).toHaveLength(0);

    // Home is under the screen: Go to Home leaves it for the one tab bar.
    await act(async () => {
      fireEvent.press(screen.getByText("provider_links.go_home"));
    });
    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(home)"]);
    const root = (
      app.getRouterState() as {
        routes: { state: { routes: { name: string }[] } }[];
      }
    ).routes[0].state;
    expect(root.routes.map((route) => route.name)).toEqual(["(auth)/(tabs)"]);
  });

  // The login screen is outside the signed-in routes: the link goes where a
  // cold launch's does.
  test("opens in Home from the login screen", async () => {
    await renderRouter({ ...routes }, { initialUrl: "/login" });

    await openLink(IMDB_LINK);

    expect(await screen.findByText(/^item page/)).toBeTruthy();
    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(home)",
      "items",
      "page",
    ]);
  });

  test("says a bare streamyfin://open is not a valid link", async () => {
    await renderRouter({ ...routes }, { initialUrl: "/" });
    await navigateTo("/(auth)/(tabs)/(libraries)");

    await openLink("streamyfin://open");

    expect(await screen.findByText("provider_links.invalid")).toBeTruthy();
    expect(screen.queryByText(/^library /)).toBeNull();
    expect(api.mock.history.get).toHaveLength(0);
  });

  test("leaves the app's other links as they were", async () => {
    await renderRouter({ ...routes }, { initialUrl: "/" });
    await navigateTo("/(auth)/(tabs)/(search)/persons/p-7");

    await openLink("trackplayer://notification.click");

    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(search)",
      "persons",
      "[personId]",
    ]);
  });
});

describe("a link that launched the app", () => {
  test("opens the page with Home under it", async () => {
    await launchWith(IMDB_LINK);

    expect(await screen.findByText(/^item page/)).toBeTruthy();
    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(home)",
      "items",
      "page",
    ]);

    await goBack();
    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(home)"]);
    expect(screen.getByText(/^home/)).toBeTruthy();
  });

  test("says a bare streamyfin://open is not a valid link", async () => {
    await launchWith("streamyfin://open");

    expect(await screen.findByText("provider_links.invalid")).toBeTruthy();
    expect(screen.queryByText(/^library /)).toBeNull();
  });
});

describe("a link opened while signed out", () => {
  beforeEach(() => {
    store.set(apiAtom, null as never);
    store.set(userAtom, null as never);
  });

  // The stored session comes back after the link arrived: the lookup runs in
  // it, and the login screen never shows.
  test("waits for the stored session, and opens the title in it", async () => {
    store.set(restoredAtom, false);
    await launchWith(IMDB_LINK);
    expect(screen.getByText("provider_links.looking")).toBeTruthy();
    expect(api.mock.history.get).toHaveLength(0);

    await signIn();
    await act(async () => {
      store.set(restoredAtom, true);
    });

    expect(await screen.findByText('item page {"id":"m-1"}')).toBeTruthy();
    expect(screen.queryByText(/^login/)).toBeNull();
    await goBack();
    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(home)"]);
  });

  test("carries a cold-launch link through sign-in, with Home under the title", async () => {
    store.set(restoredAtom, false);
    await launchWith(IMDB_LINK);
    // Nothing was stored: restoring ends signed out.
    await act(async () => {
      store.set(restoredAtom, true);
    });
    expect(await screen.findByText(/^login/)).toBeTruthy();
    expect(api.mock.history.get).toHaveLength(0);

    await signIn();

    expect(await screen.findByText('item page {"id":"m-1"}')).toBeTruthy();
    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(home)",
      "items",
      "page",
    ]);
    await goBack();
    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(home)"]);
    expect(screen.getByText(/^home/)).toBeTruthy();
  });

  test("looks the title up for the account that signed in", async () => {
    await launchWith(IMDB_LINK);
    expect(await screen.findByText(/^login/)).toBeTruthy();

    await signIn({ Id: "user-2", ServerId: "server-1" });

    expect(await screen.findByText(/^item page/)).toBeTruthy();
    expect(api.mock.history.get.map(userIdOf)).toEqual(["user-2"]);
  });

  test("carries a link opened on the login screen through sign-in", async () => {
    await renderRouter({ ...routes }, { initialUrl: "/login" });

    await openLink(IMDB_LINK);
    expect(await screen.findByText(/^login/)).toBeTruthy();
    expect(api.mock.history.get).toHaveLength(0);

    await signIn();

    expect(await screen.findByText('item page {"id":"m-1"}')).toBeTruthy();
  });

  test("opens the newest of the links tapped before signing in", async () => {
    api.mock.reset();
    serveItems([MOVIE, SERIES]);
    await launchWith(IMDB_LINK);
    expect(await screen.findByText(/^login/)).toBeTruthy();
    await openLink(TVDB_LINK);
    expect(await screen.findByText(/^login/)).toBeTruthy();

    await signIn();

    expect(await screen.findByText('series page {"id":"s-1"}')).toBeTruthy();
    expect(screen.queryByText(/^item page/)).toBeNull();
    await goBack();
    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(home)"]);
  });

  test.each([true, false])(
    "reports malformed input after login (previous link %s)",
    async (previous) => {
      const invalid = "streamyfin://open/imdb/nm0000206";
      await launchWith(previous ? IMDB_LINK : invalid);
      expect(await screen.findByText(/^login/)).toBeTruthy();
      if (previous) {
        await openLink(invalid);
        expect(await screen.findByText(/^login/)).toBeTruthy();
      }
      await signIn();
      expect(await screen.findByText("provider_links.invalid")).toBeTruthy();
      expect(api.mock.history.get).toHaveLength(0);
    },
  );

  test("signs in to Home when no link was opened", async () => {
    await renderRouter({ ...routes }, { initialUrl: "/login" });

    await signIn();

    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(home)"]);
    expect(screen.getByText(/^home/)).toBeTruthy();
    expect(api.mock.history.get).toHaveLength(0);
  });

  test("opens a held link once only", async () => {
    await launchWith(IMDB_LINK);
    expect(await screen.findByText(/^login/)).toBeTruthy();
    await signIn();
    expect(await screen.findByText(/^item page/)).toBeTruthy();

    await act(async () => {
      store.set(userAtom, null as never);
      store.set(apiAtom, null as never);
    });
    expect(await screen.findByText(/^login/)).toBeTruthy();
    await signIn();

    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(home)"]);
    expect(api.mock.history.get).toHaveLength(1);
  });

  // The lookup belonged to the session that signed out: the next sign-in,
  // maybe another account's, starts at Home.
  test("drops a lookup the user signed out of", async () => {
    const reply = held();
    api.mock.reset();
    api.mock.onGet(ITEMS).reply(reply.reply);
    await signIn();
    await renderRouter({ ...routes }, { initialUrl: "/" });
    await openLink(IMDB_LINK);
    await waitForRequests(1);

    await act(async () => {
      store.set(userAtom, null as never);
      store.set(apiAtom, null as never);
    });
    expect(await screen.findByText(/^login/)).toBeTruthy();
    expect(api.mock.history.get[0].signal?.aborted).toBe(true);
    await signIn({ Id: "user-2", ServerId: "server-1" });
    await act(async () => {
      reply.answer([200, { Items: [MOVIE] }]);
    });

    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(home)"]);
    expect(screen.queryByText(/^item page/)).toBeNull();
    expect(api.mock.history.get).toHaveLength(1);
  });
});

/** Waits for the lookup to have sent this many requests. */
const waitForRequests = async (count: number) => {
  for (let tries = 0; tries < 20; tries++) {
    if (api.mock.history.get.length >= count) return;
    await act(async () => {
      await Promise.resolve();
    });
  }
  expect(api.mock.history.get).toHaveLength(count);
};

describe("links opened one after the other", () => {
  test("opens the newer link, never the older lookup's late answer", async () => {
    const imdb = held();
    api.mock.reset();
    api.mock.onGet(ITEMS).reply((config) =>
      String(config.url).includes("hasTvdbId")
        ? [
            200,
            {
              Items: String(config.url).includes("startIndex=0")
                ? [SERIES]
                : [],
            },
          ]
        : imdb.reply(),
    );
    await renderRouter({ ...routes }, { initialUrl: "/" });
    await navigateTo("/(auth)/(tabs)/(search)/persons/p-7");
    await openLink(IMDB_LINK);
    await waitForRequests(1);

    await openLink(TVDB_LINK);
    expect(await screen.findByText('series page {"id":"s-1"}')).toBeTruthy();
    expect(api.mock.history.get[0].signal?.aborted).toBe(true);

    await act(async () => {
      imdb.answer([200, { Items: [MOVIE] }]);
    });
    expect(screen.getByText('series page {"id":"s-1"}')).toBeTruthy();
    expect(screen.queryByText(/^item page/)).toBeNull();

    // Neither resolver is left in the stack: Back returns to the screen the
    // first link interrupted.
    await goBack();
    expect(screen).toHaveSegments([
      "(auth)",
      "(tabs)",
      "(search)",
      "persons",
      "[personId]",
    ]);
  });

  test("a malformed link cancels the older lookup and Back skips it", async () => {
    const imdb = held();
    api.mock.reset();
    api.mock.onGet(ITEMS).reply(imdb.reply);
    await renderRouter({ ...routes }, { initialUrl: "/" });
    await navigateTo("/(auth)/(tabs)/(tv-settings)");
    await openLink(IMDB_LINK);
    await waitForRequests(1);

    await openLink("streamyfin://open/imdb/nm0000206");
    expect(await screen.findByText("provider_links.invalid")).toBeTruthy();
    expect(api.mock.history.get[0].signal?.aborted).toBe(true);
    await act(async () => {
      imdb.answer([200, { Items: [MOVIE] }]);
    });
    expect(screen.getByText("provider_links.invalid")).toBeTruthy();

    await goBack();
    expect(screen).toHaveSegments(["(auth)", "(tabs)", "(tv-settings)"]);
  });
});

describe("a session change during a lookup", () => {
  test.each([
    ["another account", { Id: "user-2", ServerId: "server-1" }],
    ["another server", { Id: "user-1", ServerId: "server-2" }],
  ])(
    "to %s and back stays cancelled even after a late answer",
    async (_case, next) => {
      const reply = held();
      api.mock.reset();
      api.mock.onGet(ITEMS).reply(reply.reply);
      const nextApi = makeApi();
      nextApi.mock.onGet(ITEMS).reply(200, { Items: [MOVIE] });
      await renderRouter({ ...routes }, { initialUrl: "/" });
      await navigateTo("/(auth)/(tabs)/(tv-settings)");
      await openLink(IMDB_LINK);
      await waitForRequests(1);

      await signIn(next, nextApi);
      await signIn();
      expect(api.mock.history.get).toHaveLength(1);
      expect(api.mock.history.get[0].signal?.aborted).toBe(true);
      await act(async () => {
        reply.answer([200, { Items: [MOVIE] }]);
      });

      expect(
        await screen.findByText("provider_links.session_changed"),
      ).toBeTruthy();
      expect(screen.queryByText(/^linked item page/)).toBeNull();
      expect(nextApi.mock.history.get).toHaveLength(0);

      api.mock.resetHandlers();
      serveItems([MOVIE]);
      await fireEvent.press(screen.getByText("provider_links.retry"));
      expect(await screen.findByText(/^linked item page/)).toBeTruthy();
      await goBack();
      expect(screen).toHaveSegments(["(auth)", "(tabs)", "(tv-settings)"]);
    },
  );
});

describe("Back from Seerr detail", () => {
  beforeEach(() => {
    api.mock.reset();
    api.mock.onGet(ITEMS).reply(200, { Items: [] });
    mockClient = makeSeerrApi(() => ({
      data: seerrSearchPage([{ id: 1396, mediaType: "tv" }]),
    }));
  });
  test("returns Home on cold launch", async () => {
    await launchWith(TVDB_LINK);
    expect(
      await screen.findByText('seerr {"id":"1396","mediaType":"tv"}'),
    ).toBeTruthy();
    await goBack();
    expect(screen.getByText(/^home /)).toBeTruthy();
  });
  test.each(["/(auth)/(tabs)/(search)/persons/p-7", "/(auth)/now-playing"])(
    "returns to %s in a running app",
    async (href) => {
      await renderRouter({ ...routes }, { initialUrl: "/" });
      await navigateTo(href);
      await openLink(TVDB_LINK);
      expect(await screen.findByText(/^seerr /)).toBeTruthy();
      await goBack();
      expect(
        screen.getByText(
          href.endsWith("now-playing") ? /^now playing / : /^person page .*p-7/,
        ),
      ).toBeTruthy();
    },
  );
});

test.each(["/(auth)/(tabs)/(search)", "/(auth)/(tabs)/(tv-settings)"])(
  "opens setup without the More tab and returns to %s",
  async (href) => {
    api.mock.reset();
    api.mock.onGet(ITEMS).reply(200, { Items: [] });
    await renderRouter({ ...routes }, { initialUrl: "/" });
    await navigateTo(href);
    await openLink(TVDB_LINK);
    await fireEvent.press(
      await screen.findByText("provider_links.seerr_settings"),
    );
    expect(await screen.findByText(/^Seerr settings /)).toBeTruthy();
    await goBack();
    expect(screen).toHaveSegments(href.split("/").slice(1));
  },
);

describe("Seerr choices", () => {
  beforeEach(() => {
    api.mock.reset();
    api.mock.onGet(ITEMS).reply(200, { Items: [] });
    const movie = { id: 603, mediaType: "movie", title: "The Matrix" };
    mockClient = makeSeerrApi(() => ({
      data: seerrSearchPage([
        movie,
        movie,
        { id: 1396, mediaType: "tv", name: "Breaking Bad" },
        { id: 9, mediaType: "person", name: "Actor" },
      ]),
    }));
  });

  test.each([
    [null, "(tabs)/(home)", "The Matrix", "603", "movie"],
    [
      "/(auth)/(tabs)/(search)/persons/p-7",
      "(tabs)/(search)",
      "Breaking Bad",
      "1396",
      "tv",
    ],
    ["/(auth)/now-playing", "linked/(home)", "The Matrix", "603", "movie"],
  ] as const)(
    "opens the chosen title over %s and skips the chooser on Back",
    async (href, stack, title, id, mediaType) => {
      if (href) {
        await renderRouter({ ...routes }, { initialUrl: "/" });
        await navigateTo(href);
        await openLink(IMDB_LINK);
      } else {
        await launchWith(IMDB_LINK);
      }
      await fireEvent.press(await screen.findByText(title));
      expect(
        await screen.findByText(
          `seerr {"id":"${id}","mediaType":"${mediaType}"}`,
        ),
      ).toBeTruthy();
      expect(screen).toHaveSegments([
        "(auth)",
        ...stack.split("/"),
        "seerr",
        "page",
      ]);
      await goBack();
      expect(
        screen.getByText(
          !href
            ? /^home /
            : href.endsWith("now-playing")
              ? /^now playing /
              : /^person page .*p-7/,
        ),
      ).toBeTruthy();
    },
  );

  test("can leave without opening a title", async () => {
    await launchWith(IMDB_LINK);
    await screen.findByText("Breaking Bad");
    await goBack();
    expect(screen.getByText(/^home /)).toBeTruthy();
  });
});
