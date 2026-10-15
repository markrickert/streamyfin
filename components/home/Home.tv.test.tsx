import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { getDefaultStore } from "jotai";
import { useState } from "react";
import { StyleSheet } from "react-native";
import { prefetchServerImage } from "@/components/common/ServerImage";
import {
  CARD_IMAGE_WIDTH_STEP_PX,
  MAX_CARD_IMAGE_WIDTH_PX,
} from "@/constants/Images";
import { TV_HOME_ROW_MOUNT_DISTANCE } from "@/constants/TVSizes";
import { apiAtom } from "@/providers/JellyfinProvider";
import type { makeApi } from "@/test-utils/jellyfinApi";
import { SortByOption, SortOrderOption } from "@/utils/atoms/filters";
import type { Home as HomeLayout } from "@/utils/atoms/settings";
import { scaleSize } from "@/utils/scaleSize";
import { Home } from "./Home.tv";

// The TV Home screen's behaviour, pinned before its re-renders were isolated
// (.scratchpad tv-performance ticket 02). The perf scenarios for the same
// screen are in Home.tv.perf-test.tsx.

const defaultSettings = {
  home: null as HomeLayout | null,
  hiddenLibraries: [] as string[],
  mergeNextUpAndContinueWatching: false,
  showUpcomingOnHome: false,
  useEpisodeImagesForNextUp: false,
  streamyStatsMovieRecommendations: false,
  streamyStatsSeriesRecommendations: false,
  streamyStatsPromotedWatchlists: false,
  showHomeBackdrop: true,
  showHeroCarousel: true,
  tvTypographyScale: "default",
};
type HomeSettings = typeof defaultSettings;

let mockSettings: HomeSettings = defaultSettings;

const mockPush = jest.fn();

// Commits per poster card, by item id. A Profiler counts a card's own state
// updates (its focus) as well as re-renders coming down from its row.
const mockCardCommits: Record<string, number> = {};

jest.mock("@/components/tv/TVPosterCard", () => {
  const { Profiler } = jest.requireActual("react");
  const actual = jest.requireActual("@/components/tv/TVPosterCard");
  return {
    ...actual,
    TVPosterCard: (props: { item: BaseItemDto }) => (
      <Profiler
        id={props.item.Id!}
        onRender={(id: string) => {
          mockCardCommits[id] = (mockCardCommits[id] ?? 0) + 1;
        }}
      >
        <actual.TVPosterCard {...props} />
      </Profiler>
    ),
  };
});

jest.mock("@/utils/atoms/settings", () => ({
  TVTypographyScale: { Default: "default" },
  useSettings: () => ({
    settings: mockSettings,
    updateSettings: () => {},
    pluginSettings: undefined,
  }),
}));

jest.mock("@/providers/JellyfinProvider", () => {
  const { atom } = jest.requireActual("jotai");
  const { makeApi: make } = jest.requireActual("@/test-utils/jellyfinApi");
  return {
    apiAtom: atom(make()),
    userAtom: atom({ Id: "user-1" }),
    cacheVersionAtom: atom(0),
  };
});

jest.mock("@/hooks/useNetworkStatus", () => ({
  useNetworkStatus: () => ({
    isConnected: true,
    serverConnected: true,
    loading: false,
    retryCheck: () => {},
  }),
}));

jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, params?: any) =>
      params?.libraryName ? `${key}:${params.libraryName}` : key,
  }),
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// Home regaining focus is simulated by calling the latest focus effect.
const mockUseFocusEffect = jest.fn();

jest.mock("expo-router", () => ({
  useSegments: () => ["(auth)", "(tabs)"],
  useFocusEffect: (effect: () => void) => mockUseFocusEffect(effect),
}));

jest.mock(
  "react-native-mmkv",
  () => jest.requireActual("@/test-utils/mmkv").mmkvModule,
);

jest.mock("@/components/common/TouchableItemRouter", () => ({
  getItemNavigation: (item: BaseItemDto, from: string) =>
    `/items/${item.Id}?from=${from}`,
}));

jest.mock("@/hooks/useAppRouter", () => () => ({
  push: mockPush,
}));

jest.mock(
  "@/hooks/useTVItemActionModal",
  () =>
    jest.requireActual("@/test-utils/tvItemActionModal")
      .tvItemActionModalModule,
);

const { tvItemActionModalMock } = jest.requireActual(
  "@/test-utils/tvItemActionModal",
);

jest.mock("@/hooks/useRevalidatePlaybackProgressCache", () => ({
  useInvalidatePlaybackProgressCache: () => () => {},
}));

jest.mock("@/hooks/useRemapHiddenLibraries", () => ({
  useRemapHiddenLibraries: () => {},
}));

jest.mock("@/utils/tvDiscovery/sync", () => ({
  updateTVDiscovery: () => {},
}));

jest.mock(
  "@/components/common/ServerImage",
  () => jest.requireActual("@/test-utils/serverImage").serverImageModule,
);

jest.mock("@/components/home/StreamystatsRecommendations.tv", () => {
  const { View, Text } = jest.requireActual("react-native");
  return {
    StreamystatsRecommendations: ({ title }: { title: string }) => (
      <View testID='streamystats-recommendations'>
        <Text>{title}</Text>
      </View>
    ),
  };
});

const api = getDefaultStore().get(apiAtom) as ReturnType<typeof makeApi>;

const ROW_LENGTH = 10;

const items = (prefix: string, type: "Movie" | "Episode"): BaseItemDto[] =>
  Array.from({ length: ROW_LENGTH }, (_, index) => ({
    Id: `${prefix}-${index}`,
    Name: `${prefix} ${index}`,
    Type: type,
    SeriesName: type === "Episode" ? `${prefix} series ${index}` : undefined,
    ImageTags: { Primary: `tag-${prefix}-${index}` },
    BackdropImageTags: [`backdrop-${prefix}-${index}`],
    ParentThumbItemId:
      type === "Episode" ? `thumb-${prefix}-${index}` : undefined,
    ParentThumbImageTag:
      type === "Episode" ? `tag-thumb-${prefix}-${index}` : undefined,
    ParentIndexNumber: 1,
    IndexNumber: index + 1,
    UserData: { PlayedPercentage: 40 },
  }));

const stubServer = () => {
  api.mock.reset();
  api.mock.onGet(/\/UserViews\?/).reply(200, {
    Items: [
      { Id: "movies", Name: "Movies", CollectionType: "movies" },
      { Id: "shows", Name: "Shows", CollectionType: "tvshows" },
    ],
  });
  api.mock
    .onGet(/\/UserItems\/Resume/)
    .reply(200, { Items: items("Resume", "Movie") });
  api.mock
    .onGet(/\/Shows\/NextUp/)
    .reply(200, { Items: items("NextUp", "Episode") });
  api.mock
    .onGet(/\/Items\/Latest/)
    .reply((config) => [
      200,
      new URL(config.url!).searchParams.get("parentId") === "shows"
        ? items("LatestShow", "Episode")
        : items("LatestMovie", "Movie"),
    ]);
  api.mock
    .onGet(/\/Items\/Suggestions/)
    .reply(200, { Items: items("Suggested", "Movie") });
  api.mock.onGet(/\/Items(?!\/(Latest|Suggestions))/).reply(200, {
    Items: items("CustomItem", "Movie"),
  });
};

let queryClient: QueryClient;

const Wrapper = ({ children }: { children: React.ReactNode }) => {
  const [client] = useState(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { gcTime: Number.POSITIVE_INFINITY, retry: false },
      },
    });
    return queryClient;
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

/**
 * A card's artwork, by the id of its item. The artwork sits inside the card's
 * pressable while the title is drawn below it, so this is where the remote's
 * events land. The backdrop loads the same item's Backdrop image; that one is
 * left out.
 */
const card = (itemId: string) =>
  screen.getByTestId(new RegExp(`/Items/${itemId}/Images/(?!Backdrop)`));

/**
 * Lays Home out as a TV would: the rows this tall, the screen this tall and
 * scrolled this far. Jest has no layout, so Home sees only what this reports.
 */
const layOut = async ({
  rowsHeight,
  screenHeight = 1080,
  scrolledTo = 0,
}: {
  rowsHeight: number;
  screenHeight?: number;
  scrolledTo?: number;
}) => {
  const rows = screen.getByTestId("tv-home-rows");
  const list = rows.parent!.parent!;
  await act(async () => {
    fireEvent(rows, "layout", {
      nativeEvent: { layout: { y: 0, height: rowsHeight } },
    });
    fireEvent(list, "layout", {
      nativeEvent: { layout: { y: 0, height: screenHeight } },
    });
    fireEvent.scroll(list, {
      nativeEvent: {
        contentOffset: { y: scrolledTo },
        layoutMeasurement: { height: screenHeight },
      },
    });
  });
};

/** Scrolls far enough, often enough, that every Home row mounts. */
const mountAllRows = async () => {
  for (let row = 0; row < 10; row++) {
    await layOut({ rowsHeight: 0 });
  }
};

const withSettings = (overrides: Partial<HomeSettings>) => {
  mockSettings = { ...defaultSettings, ...overrides };
};

describe("Home.tv behaviours", () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ["performance"] });
    mockPush.mockClear();
    tvItemActionModalMock.showItemActions.mockClear();
    jest.mocked(prefetchServerImage).mockClear();
    stubServer();
    for (const key of Object.keys(mockCardCommits)) {
      delete mockCardCommits[key];
    }
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("initial focus (hasTVPreferredFocus) is given to the first poster when hero is hidden", async () => {
    withSettings({ showHeroCarousel: false, showHomeBackdrop: true });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("Resume 0");

    type Node = ReturnType<typeof screen.toJSON>;
    const findNodesWithPreferredFocus = (node: Node | string): any[] => {
      if (!node || typeof node === "string") return [];
      if (Array.isArray(node)) {
        return node.flatMap(findNodesWithPreferredFocus);
      }
      const self = node.props?.hasTVPreferredFocus === true ? [node] : [];
      const children = (node.children ?? []).flatMap((c) =>
        findNodesWithPreferredFocus(c as Node | string),
      );
      return [...self, ...children];
    };

    const preferredNodes = findNodesWithPreferredFocus(screen.toJSON());
    expect(preferredNodes).toHaveLength(1);
  });

  test("press opens the item", async () => {
    withSettings({ showHeroCarousel: false });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("Resume 0");
    fireEvent.press(card("Resume-0"));

    expect(mockPush).toHaveBeenCalledWith("/items/Resume-0?from=(home)");
  });

  test("long press opens the action modal", async () => {
    withSettings({ showHeroCarousel: false });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("Resume 0");
    fireEvent(card("Resume-0"), "longPress");

    expect(tvItemActionModalMock.showItemActions).toHaveBeenCalledWith(
      expect.objectContaining({ Id: "Resume-0" }),
    );
  });

  test("'See all' at the end of a row navigates to the library detail", async () => {
    withSettings({ showHeroCarousel: false });

    await render(<Home />, { wrapper: Wrapper });

    const seeAllButtons = await screen.findAllByText("common.seeAll");
    expect(seeAllButtons.length).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.press(seeAllButtons[0]);
    });

    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/[libraryId]",
      params: {
        libraryId: "movies",
        sortBy: SortByOption.DateCreated,
        sortOrder: SortOrderOption.Descending,
        fromSeeAll: "true",
      },
    });
  });

  test("custom Home sections render when configured in settings", async () => {
    withSettings({
      showHeroCarousel: false,
      home: {
        sections: [
          {
            title: "Custom Section Title",
            items: { limit: 10 },
          },
        ],
      },
    });

    await render(<Home />, { wrapper: Wrapper });

    expect(await screen.findByText("Custom Section Title")).toBeTruthy();
    expect(await screen.findByText("CustomItem 0")).toBeTruthy();
  });

  test("Streamystats rows keep their position after recently added sections", async () => {
    withSettings({
      showHeroCarousel: false,
      streamyStatsMovieRecommendations: true,
    });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("Resume 0");
    await mountAllRows();

    // Wait for Recently Added rows to appear
    await screen.findByText("home.recently_added_in:Movies");
    await screen.findByText("home.recently_added_in:Shows");

    // Verify streamystats recommendation row is rendered
    expect(
      await screen.findByText(
        "home.settings.plugins.streamystats.recommended_movies",
      ),
    ).toBeTruthy();
  });

  test("useEpisodeImagesForNextUp preference requests episode primary image instead of parent thumb", async () => {
    withSettings({
      showHeroCarousel: false,
      useEpisodeImagesForNextUp: true,
    });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("NextUp 0");

    // When useEpisodeImagesForNextUp is true, NextUp-0 should request episode primary image with tag-NextUp-0
    const episodeImage = screen.getByTestId(
      /\/Items\/NextUp-0\/Images\/Primary.*tag=tag-NextUp-0/,
    );
    expect(episodeImage).toBeTruthy();
  });

  // TV performance ticket 03: landscape cards asked for 700 pixel tall artwork
  // whatever their drawn size, overflowing the TV image memory cache.
  test("posters request their artwork at the size they are drawn", async () => {
    withSettings({ showHeroCarousel: false });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("Resume 0");

    const posterUrls = screen
      .getAllByTestId(/\/Items\/.*\/Images\/(?!Backdrop\/0)/)
      .map((image) => new URL(image.props.testID.replace(/^image /, "")));
    expect(posterUrls.length).toBeGreaterThan(0);

    for (const url of posterUrls) {
      const fillWidth = Number(url.searchParams.get("fillWidth"));
      expect(fillWidth % CARD_IMAGE_WIDTH_STEP_PX).toBe(0);
      expect(fillWidth).toBeGreaterThan(0);
      expect(fillWidth).toBeLessThanOrEqual(MAX_CARD_IMAGE_WIDTH_PX);

      const fillHeight = url.searchParams.get("fillHeight");
      if (fillHeight !== null) {
        expect(Number(fillHeight)).toBe(Math.round((fillWidth * 9) / 16));
      }
    }
  });

  // TV performance ticket 04: the glow was a shadow on a view without a
  // background, which iOS can only draw in an offscreen pass, on every
  // focus animation. With an opaque, rounded background React Native gives
  // the layer a shadow path instead.
  test("a focused poster's glow sits on an opaque, rounded layer", async () => {
    withSettings({ showHeroCarousel: false });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("Resume 0");
    await act(async () => {
      fireEvent(card("Resume-0"), "focus");
    });

    type Node = ReturnType<typeof screen.toJSON>;
    const glowStyles = (node: Node | string): any[] => {
      if (!node || typeof node === "string") return [];
      if (Array.isArray(node)) return node.flatMap(glowStyles);
      const style = StyleSheet.flatten(node.props.style);
      const own = style?.shadowOpacity > 0 ? [style] : [];
      return [...own, ...(node.children ?? []).flatMap(glowStyles)];
    };
    const glows = glowStyles(screen.toJSON());
    expect(glows).toHaveLength(1);
    expect(glows[0].backgroundColor).toMatch(/^#[0-9a-f]{6}$/i);
    expect(glows[0].borderRadius).toBeGreaterThan(0);
  });

  test("a focus move re-renders only the card losing focus and the card gaining it", async () => {
    withSettings({ showHeroCarousel: false, showHomeBackdrop: true });

    await render(<Home />, { wrapper: Wrapper });
    await screen.findByText("LatestMovie 0");

    await act(async () => {
      fireEvent(card("Resume-0"), "focus");
    });
    // Past the backdrop debounce and its crossfade.
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    const before = { ...mockCardCommits };

    await act(async () => {
      fireEvent(card("Resume-0"), "blur");
      fireEvent(card("Resume-1"), "focus");
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    const recommitted = Object.keys(mockCardCommits).filter(
      (id) => mockCardCommits[id] !== before[id],
    );
    expect(recommitted.sort()).toEqual(["Resume-0", "Resume-1"]);
  });

  test("a focus move loads the backdrop when it is drawn", async () => {
    withSettings({ showHeroCarousel: false, showHomeBackdrop: true });

    await render(<Home />, { wrapper: Wrapper });
    await screen.findByText("Resume 0");
    await act(async () => {
      fireEvent(card("Resume-0"), "focus");
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    expect(prefetchServerImage).toHaveBeenCalledWith(
      expect.stringContaining("/Items/Resume-0/Images/Backdrop"),
      expect.anything(),
      "disk",
    );
  });

  test.each([
    [
      "the backdrop is off",
      { showHeroCarousel: false, showHomeBackdrop: false },
    ],
    ["the hero is shown", { showHeroCarousel: true, showHomeBackdrop: true }],
  ])(
    "a focus move in a row does no backdrop work when %s",
    async (_, settings) => {
      withSettings(settings);

      await render(<Home />, { wrapper: Wrapper });
      await screen.findByText("LatestMovie 0");
      // The hero loads the backdrop of its own featured item.
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      const loadsBefore = jest.mocked(prefetchServerImage).mock.calls.length;

      await act(async () => {
        fireEvent(card("LatestMovie-0"), "focus");
      });
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });

      expect(jest.mocked(prefetchServerImage).mock.calls).toHaveLength(
        loadsBefore,
      );
    },
  );

  /** The paths Home has requested, without their query strings. */
  const requestedPaths = (since = 0) =>
    new Set(
      api.mock.history.get
        .slice(since)
        .map((request) => new URL(request.url!).pathname),
    );

  // TV performance ticket 06: with polling gone, these two refreshes are what
  // keeps Home fresh. WebSocketProvider.test.tsx checks that a library change
  // invalidates ["home"].
  test("a library refresh refetches every Home row", async () => {
    withSettings({ showHeroCarousel: true });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("Resume 0");

    const firstLoad = requestedPaths();
    const requestsBefore = api.mock.history.get.length;

    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["home"] });
    });

    expect(requestedPaths(requestsBefore)).toEqual(firstLoad);
  });

  test("Home regaining focus refetches every Home row", async () => {
    withSettings({ showHeroCarousel: true });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("Resume 0");

    const firstLoad = requestedPaths();
    const focus = async () => {
      await act(async () => {
        mockUseFocusEffect.mock.lastCall?.[0]();
      });
    };
    // The first focus is the mount, which already fetched; the refresh
    // after it is throttled to one every 30 seconds.
    await focus();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(31_000);
    });
    const requestsBefore = api.mock.history.get.length;

    await focus();

    expect(requestedPaths(requestsBefore)).toEqual(firstLoad);
  });

  // TV performance ticket 06: every row mounted and fetched at once, however
  // far below the screen it was.
  test("rows below the screen send no request until the screen scrolls near them", async () => {
    withSettings({ showHeroCarousel: false });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("Resume 0");
    const showsRequested = () =>
      api.mock.history.get.some(
        (request) =>
          request.url!.includes("/Items/Latest") &&
          request.url!.includes("parentId=shows"),
      );

    // The end of the rows is just past the mount distance below the screen.
    const rowsHeight = 1080 + scaleSize(TV_HOME_ROW_MOUNT_DISTANCE) + 100;
    await layOut({ rowsHeight });
    expect(showsRequested()).toBe(false);
    expect(screen.queryByText("home.recently_added_in:Shows")).toBeNull();

    // Scrolled until it is within the distance.
    await layOut({ rowsHeight, scrolledTo: 200 });
    expect(await screen.findByText("LatestShow 0")).toBeTruthy();
    expect(showsRequested()).toBe(true);
  });

  // TV performance ticket 06: every Home row polled the server once a
  // minute, re-rendering its row and re-saving the query cache while idle.
  // Freshness comes from WebSocket events and the refresh on regaining focus.
  test("an idle Home sends no requests across several former polling intervals", async () => {
    withSettings({ showHeroCarousel: true });

    await render(<Home />, { wrapper: Wrapper });

    await screen.findByText("Resume 0");

    const requestsBefore = api.mock.history.get.length;

    await act(async () => {
      await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
    });

    expect(api.mock.history.get.length).toBe(requestsBefore);
  });
});
