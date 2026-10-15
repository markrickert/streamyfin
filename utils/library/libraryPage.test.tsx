import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import { getDefaultStore } from "jotai";
import { useState } from "react";
import type { makeApi } from "@/test-utils/jellyfinApi";
import { stubReactNative } from "@/test-utils/reactNative";

// The TV library grid on app/(auth)/(tabs)/(libraries)/[libraryId].tsx: a spec
// under app/ would become a route. The screen, its queries and the poster
// cards are real; the performance scenario is libraryPage.perf-test.tsx.

const mockPush = jest.fn();
// What the screen hands each focus guide. The real one turns destinations
// into native view tags, which Jest views do not have.
const mockGuideDestinations: unknown[][] = [];

jest.mock("react-native/Libraries/Components/TV/TVFocusGuideView", () => {
  const { View } = jest.requireActual("react-native");
  return {
    __esModule: true,
    default: ({ destinations, ...props }: { destinations?: unknown[] }) => {
      if (destinations) mockGuideDestinations.push(destinations);
      return <View {...props} />;
    },
  };
});

jest.mock("@/utils/atoms/settings", () => ({
  TVTypographyScale: { Default: "default" },
  useSettings: () => ({
    settings: { tvTypographyScale: "default", hiddenLibraries: [] },
    updateSettings: () => {},
    pluginSettings: undefined,
  }),
}));
jest.mock("@/providers/JellyfinProvider", () => {
  const { atom } = jest.requireActual("jotai");
  const { makeApi: make } = jest.requireActual("@/test-utils/jellyfinApi");
  return { apiAtom: atom(make()), userAtom: atom({ Id: "user-1" }) };
});
jest.mock(
  "react-native-mmkv",
  () => jest.requireActual("@/test-utils/mmkv").mmkvModule,
);
jest.mock(
  "react-native-reanimated",
  () => jest.requireActual("@/test-utils/reanimated").reanimatedModule,
);
jest.mock("@gorhom/bottom-sheet", () =>
  jest.requireActual("@gorhom/bottom-sheet/mock"),
);
jest.mock("expo-router", () => {
  const { useEffect: useMountEffect } = jest.requireActual("react");
  return {
    useLocalSearchParams: () => ({ libraryId: "movies" }),
    // The screen is focused for as long as it is mounted.
    useFocusEffect: (effect: () => undefined | (() => void)) =>
      useMountEffect(effect, [effect]),
    useNavigation: () => ({ setOptions: () => {}, getState: () => ({}) }),
    useSegments: () => ["(auth)", "(tabs)", "(libraries)"],
  };
});
jest.mock("expo-router/react-navigation", () => ({
  useHeaderHeight: () => 0,
  NavigationContext: jest.requireActual("react").createContext(undefined),
}));
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/hooks/useAppRouter", () => () => ({
  push: mockPush,
  replace: () => {},
}));
jest.mock("@/hooks/useTVItemActionModal", () => ({
  useTVItemActionModal: () => ({ showItemActions: () => {} }),
}));
jest.mock("@/hooks/useRefreshLibraryOnFocus", () => ({
  useRefreshLibraryOnFocus: () => {},
}));
jest.mock("@/hooks/useLibraryPlayQueue", () => ({
  useLibraryPlayQueue: () => ({
    playAll: () => {},
    shuffle: () => {},
    isStarting: false,
  }),
}));
jest.mock("@/components/cards/useCardGrid", () => ({
  useCardGrid: () => ({
    data: [],
    renderItem: () => null,
    keyExtractor: () => "",
    rowGap: 0,
    actionSheet: null,
  }),
}));
jest.mock("@/providers/DownloadProvider", () => ({
  useDownload: () => ({}),
}));
jest.mock("@/hooks/useMarkAsPlayed", () => ({
  useMarkAsPlayed: () => () => {},
}));
jest.mock("@/components/common/TouchableItemRouter", () => ({
  getItemNavigation: (item: BaseItemDto) => `/items/${item.Id}`,
}));
// Named after the URL it loads, so a card can be found by its artwork: the
// artwork sits inside the card's pressable, the title below it.
jest.mock("@/components/common/ServerImage", () => {
  const { View } = jest.requireActual("react-native");
  return {
    Image: (props: { source?: { uri?: string } }) => (
      <View testID={`image ${props.source?.uri}`} {...props} />
    ),
    prefetchServerImage: async () => true,
  };
});
// FlashList measures its layout natively; its own Jest setup gives it sizes.
require("@shopify/flash-list/jestSetup");

const PAGE_SIZE = 36;

const movie = (index: number): BaseItemDto => ({
  Id: `movie-${index}`,
  Name: `Movie ${index}`,
  Type: "Movie",
  ImageTags: { Primary: `tag-${index}` },
});

let Page: React.ComponentType;
let api: ReturnType<typeof makeApi>;

beforeAll(() => {
  stubReactNative({ isTV: true });
  // Required after the stub: the screen reads Platform as it loads.
  Page = require("@/app/(auth)/(tabs)/(libraries)/[libraryId]").default;
  api = getDefaultStore().get(
    require("@/providers/JellyfinProvider").apiAtom,
  ) as ReturnType<typeof makeApi>;
});

/** Answers the library's item requests from `library`, a page at a time. */
const stubServer = (library: BaseItemDto[]) => {
  api.mock.reset();
  api.mock.onGet().reply((config) => {
    const url = new URL(config.url!);
    const query = url.searchParams;
    if (url.pathname.endsWith("/Items/movies")) {
      return [200, { Id: "movies", Name: "Movies", CollectionType: "movies" }];
    }
    if (url.pathname.endsWith("/Items") && query.get("parentId") === "movies") {
      const start = Number(query.get("startIndex") ?? 0);
      return [
        200,
        {
          Items: library.slice(start, start + PAGE_SIZE),
          TotalRecordCount: library.length,
          StartIndex: start,
        },
      ];
    }
    if (url.pathname.includes("/Filters")) {
      return [200, { Genres: [], Years: [], Tags: [] }];
    }
    if (url.pathname.endsWith("/System/Info/Public")) {
      return [200, { Version: "10.11.0" }];
    }
    return [200, { Items: [], TotalRecordCount: 0 }];
  });
};

const movies = (count: number) =>
  Array.from({ length: count }, (_, i) => movie(i));

/** startIndex of each items request the grid has sent. */
const requestedPages = () =>
  api.mock.history.get
    .map((request) => new URL(request.url!))
    .filter((url) => url.pathname.endsWith("/Items"))
    .map((url) => Number(url.searchParams.get("startIndex")));

const Wrapper = ({ children }: { children: React.ReactNode }) => {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { gcTime: Number.POSITIVE_INFINITY, retry: false },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

/**
 * Scrolls to the bottom of what is loaded. The event goes to the toolbar's
 * title, which stays mounted, and reaches the grid's scroll view from there.
 */
let scrolledTo = 0;
const scrollToEnd = async () => {
  // Further each time: the grid only looks for its end when the offset moves.
  scrolledTo += 100_000;
  await fireEvent.scroll(screen.getByText("Movies"), {
    nativeEvent: {
      layoutMeasurement: { height: 1080, width: 1920 },
      contentOffset: { y: scrolledTo, x: 0 },
      contentSize: { height: scrolledTo, width: 1920 },
    },
  });
};

const artwork = (itemId: string) =>
  screen.getByTestId(new RegExp(`/Items/${itemId}/Images/`));

beforeEach(() => {
  mockPush.mockClear();
  mockGuideDestinations.length = 0;
});

describe("TV library grid", () => {
  test("pressing a card opens its item", async () => {
    stubServer(movies(3));
    await render(<Page />, { wrapper: Wrapper });
    await screen.findByText("Movie 1");

    await fireEvent.press(artwork("movie-1"));

    expect(mockPush).toHaveBeenCalledWith("/items/movie-1");
  });

  test("reaching the end loads the next page", async () => {
    stubServer(movies(PAGE_SIZE * 2));
    await render(<Page />, { wrapper: Wrapper });
    await screen.findByText("Movie 0");

    await scrollToEnd();

    expect(await screen.findByText(`Movie ${PAGE_SIZE}`)).toBeTruthy();
    expect(requestedPages()).toEqual([0, PAGE_SIZE]);
  });

  test("an empty library says so", async () => {
    stubServer([]);
    await render(<Page />, { wrapper: Wrapper });

    expect(await screen.findByText("library.no_results")).toBeTruthy();
  });

  test("a playlist opens as a grid of its own", async () => {
    stubServer([
      { Id: "playlist-1", Name: "Road trip", Type: "Playlist" },
      movie(1),
    ]);
    await render(<Page />, { wrapper: Wrapper });
    await screen.findByText("Road trip");

    await fireEvent.press(artwork("playlist-1"));

    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/(auth)/(tabs)/(libraries)/[libraryId]",
      params: { libraryId: "playlist-1" },
    });
  });

  // tvOS moves the focus only to what lies straight ahead, so pressing down
  // from a toolbar button above the empty end of a short grid went nowhere.
  test("a grid shorter than one row hands the focus from above to its last card", async () => {
    stubServer(movies(2));
    await render(<Page />, { wrapper: Wrapper });
    await screen.findByText("Movie 1");

    await waitFor(() =>
      expect(mockGuideDestinations.at(-1)).toEqual([expect.anything()]),
    );
  });

  // Every page the grid drew stayed mounted, so a library browsed deep kept
  // thousands of cards and their artwork alive on an Apple TV HD.
  test("keeps only the cards near the screen mounted after ten pages", async () => {
    stubServer(movies(PAGE_SIZE * 10));
    await render(<Page />, { wrapper: Wrapper });
    await screen.findByText("Movie 0");

    // Each scroll to the end asks for more until all ten pages are in.
    await waitFor(
      async () => {
        await scrollToEnd();
        expect(requestedPages()).toHaveLength(10);
      },
      { timeout: 5000 },
    );
    await screen.findByText(`Movie ${PAGE_SIZE * 10 - 1}`);

    expect(requestedPages()).toHaveLength(10);
    expect(screen.queryAllByText(/^Movie \d+$/).length).toBeLessThan(
      PAGE_SIZE * 2,
    );
  });
});
