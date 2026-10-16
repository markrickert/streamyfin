import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen } from "@testing-library/react-native";
import { getDefaultStore } from "jotai";
import React, { useState } from "react";
import { measureRenders } from "reassure";
import { Home } from "@/components/home/Home";
import { apiAtom } from "@/providers/JellyfinProvider";
import { type makeApi } from "@/test-utils/jellyfinApi";

// FlashList measures natively; its Jest setup stubs the measurements.
require("@shopify/flash-list/jestSetup");

const defaultSettings = {
  home: null,
  hiddenLibraries: [],
  mergeNextUpAndContinueWatching: false,
  showUpcomingOnHome: false,
  useEpisodeImagesForNextUp: false,
  streamyStatsMovieRecommendations: false,
  streamyStatsSeriesRecommendations: false,
  streamyStatsPromotedWatchlists: false,
  showHomeBackdrop: true,
  showHeroCarousel: true,
};

jest.mock("@/utils/atoms/settings", () => {
  const { atom } = jest.requireActual("jotai");
  return {
    effectiveSettingsAtom: atom(defaultSettings),
    useSettings: () => ({
      settings: defaultSettings,
      updateSettings: () => {},
      pluginSettings: undefined,
    }),
  };
});
jest.mock(
  "react-native-mmkv",
  () => jest.requireActual("@/test-utils/mmkv").mmkvModule,
);
jest.mock(
  "react-native-reanimated",
  () => jest.requireActual("@/test-utils/reanimated").reanimatedModule,
);
jest.mock("@/modules", () => {
  const { View } = jest.requireActual("react-native");
  return {
    BackgroundDownloader: {},
    HeroCarouselView: (props: any) => (
      <View testID='hero-carousel' {...props} />
    ),
    isHeroCarouselAvailable: () => true,
  };
});
jest.mock("@/providers/DownloadProvider", () => ({
  useDownload: () => ({
    downloadedItems: [],
    cleanCacheDirectory: async () => {},
  }),
  DownloadProvider: ({ children }: any) => children,
}));
jest.mock("@/providers/IntroSheetProvider", () => ({
  useIntroSheet: () => ({ openIntroSheet: () => {} }),
  IntroSheetProvider: ({ children }: any) => children,
}));
jest.mock("@gorhom/bottom-sheet", () =>
  jest.requireActual("@gorhom/bottom-sheet/mock"),
);
jest.mock("@/components/common/ItemActionSheetHost", () => ({
  ItemActionSheetHost: () => null,
}));
jest.mock("@/components/common/TouchableItemRouter", () => ({
  getItemNavigation: () => "/items/page",
  itemRouter: () => "/items/page",
}));
jest.mock("@/providers/JellyfinProvider", () => {
  const { atom } = jest.requireActual("jotai");
  const { makeApi: make } = jest.requireActual("@/test-utils/jellyfinApi");
  return {
    apiAtom: atom(make()),
    userAtom: atom({ Id: "user-1" }),
    cacheVersionAtom: atom(0),
    pendingAccountSaveAtom: atom(false),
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
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-router", () => ({
  useSegments: () => ["(auth)", "(tabs)"],
  useNavigation: () => ({ setOptions: () => {}, addListener: () => () => {} }),
}));
jest.mock("@/hooks/useAppRouter", () => () => ({ push: () => {} }));
jest.mock("@/hooks/useRefreshLibraryOnFocus", () => ({
  useRefreshLibraryOnFocus: () => {},
}));
jest.mock("@/hooks/useRevalidatePlaybackProgressCache", () => ({
  useInvalidatePlaybackProgressCache: () => () => {},
}));
jest.mock("@/hooks/useRemapHiddenLibraries", () => ({
  useRemapHiddenLibraries: () => {},
}));
jest.mock(
  "@/components/common/ServerImage",
  () => jest.requireActual("@/test-utils/serverImage").serverImageModule,
);

const ROW_LENGTH = 10;
const items = (prefix: string, type: "Movie" | "Episode"): BaseItemDto[] =>
  Array.from({ length: ROW_LENGTH }, (_, index) => ({
    Id: `${prefix}-${index}`,
    Name: `${prefix} ${index}`,
    Type: type,
    SeriesName: type === "Episode" ? `${prefix} series ${index}` : undefined,
    ImageTags: { Primary: `tag-${prefix}-${index}` },
  }));

const api = getDefaultStore().get(apiAtom) as ReturnType<typeof makeApi>;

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
};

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

describe("Home Mobile Performance", () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ["performance"] });
    stubServer();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("Home mounts and scrolls", async () => {
    await measureRenders(<Home />, {
      wrapper: Wrapper,
      scenario: async () => {
        await screen.findAllByText("Resume 0");
        // Scroll down
        await act(async () => {
          jest.advanceTimersByTime(500);
        });
      },
    });
  }, 60_000);
});
