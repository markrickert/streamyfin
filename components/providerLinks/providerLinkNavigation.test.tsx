// Provider-ID links delivered to a mounted Expo Router, with real navigators:
// where Back goes after the resolver replaced itself with the title's page.
// The route tree mirrors the app's shape (no (auth) layout, the root anchor,
// a tab navigator, stacks per tab, Home's anchor, the shared group, the
// library route, TV settings, a full-screen route, the root link routes); the
// native intent, the route tracker, the resolver screens and useAppRouter are
// the app's own. Covers app/+native-intent.ts,
// app/(auth)/(tabs)/(home,libraries,search,more,tv-favorites,tv-watchlists)/open/[...link].tsx
// and app/(auth)/linked/[...link].tsx.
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
import { createStore, Provider } from "jotai";
import { Text } from "react-native";
import { makeApi } from "@/test-utils/jellyfinApi";
import { useProviderLinkOrigin } from "@/utils/providerLinks/linkRoute";

// The unit config maps expo-router to a stub with no navigators; this spec
// renders real ones.
jest.mock("expo-router", () => jest.requireActual("expo-router/build/index"));
jest.mock("@/providers/JellyfinProvider", () =>
  jest.requireActual("@/test-utils/jellyfinProvider").makeJellyfinAtomsModule(),
);

const { apiAtom, userAtom } = jest.requireMock(
  "@/providers/JellyfinProvider",
) as typeof import("@/test-utils/jellyfinProvider").jellyfinProviderModule;

const ResolverScreen = jest.requireActual(
  "@/app/(auth)/(tabs)/(home,libraries,search,more,tv-favorites,tv-watchlists)/open/[...link]",
).default;
const RootResolverScreen = jest.requireActual(
  "@/app/(auth)/linked/[...link]",
).default;
const nativeIntent = jest.requireActual("@/app/+native-intent");

type UrlListener = (event: { url: string }) => Promise<void> | void;
const urlListeners: UrlListener[] = [];

const ITEMS = /\/Items(\?|$)/;
const IMDB_LINK = "streamyfin://open/imdb/tt0133093";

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
const RootLayout = () => (
  <Provider store={store}>
    <RouteTracker />
    <Stack screenOptions={{ headerShown: false }} />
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
  [`${SHARED}/items/page`]: screenOf("item page"),
  [`${SHARED}/series/[id]`]: screenOf("series page"),
  [`${SHARED}/persons/[personId]`]: screenOf("person page"),
  [`${SHARED}/open/[...link]`]: ResolverScreen,
  "(auth)/now-playing": screenOf("now playing"),
  "(auth)/linked/[...link]": RootResolverScreen,
  "(auth)/linked/(home)/items/page": screenOf("linked item page"),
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

const navigateTo = async (href: string) => {
  await act(async () => {
    router.navigate(href as never);
  });
};

beforeEach(() => {
  urlListeners.length = 0;
  launchUrl = null;
  api = makeApi();
  api.mock.onGet(ITEMS).reply(200, {
    Items: [{ Id: "m-1", Type: "Movie", ProviderIds: { Imdb: "tt0133093" } }],
  });
  store = createStore();
  store.set(apiAtom, api as never);
  store.set(userAtom, { Id: "user-1" } as never);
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
    api.mock.onGet(ITEMS).reply(200, {
      Items: [
        {
          Id: "s-1",
          Type: "Series",
          ProviderIds: { Imdb: "tt0133093", Tvdb: "121361" },
        },
      ],
    });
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
