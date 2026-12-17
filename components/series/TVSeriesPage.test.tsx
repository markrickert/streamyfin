import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import { createStore, Provider as JotaiProvider } from "jotai";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { setExpoRouterFocused } from "@/test-utils/expoRouter";
import { makeApi } from "@/test-utils/jellyfinApi";
import { QueryWrapper } from "@/test-utils/queryWrapper";
import { nativePlayerActiveAtom } from "@/utils/atoms/nativePlayer";
import { tvSeriesSeasonModalAtom } from "@/utils/atoms/tvSeriesSeasonModal";
import { TVSeriesPage } from "./TVSeriesPage";

let mockRequestMore: (() => void) | undefined;
jest.mock("@/hooks/useSeerrSeriesRequest", () => ({
  useSeerrSeriesRequest: () => mockRequestMore,
}));

jest.mock("expo-router", () => ({
  ...jest.requireActual("@/test-utils/expoRouter").expoRouterModule,
  useSegments: () => ["(auth)", "(tabs)", "(home)"],
}));
jest.mock(
  "@/hooks/useAppRouter",
  () => jest.requireActual("@/test-utils/stubModules").appRouterModule,
);
jest.mock("@/providers/JellyfinProvider", () =>
  jest.requireActual("@/test-utils/jellyfinProvider").makeJellyfinAtomsModule(),
);
jest.mock("@/providers/OfflineModeProvider", () => ({
  useOfflineMode: () => false,
}));
jest.mock(
  "@/providers/NetworkStatusProvider",
  () => jest.requireActual("@/test-utils/appProviders").networkStatusModule,
);
jest.mock("@/providers/DownloadProvider", () => ({
  useDownload: () => ({
    refreshKey: 0,
    getDownloadedItems: () => [],
  }),
}));
jest.mock(
  "@/constants/TVTypography",
  () => jest.requireActual("@/test-utils/stubModules").emptyTVTypographyModule,
);
jest.mock("@/hooks/useTVThemeMusic", () => ({ useTVThemeMusic: () => {} }));
jest.mock("@/hooks/useShuffleQueue", () => ({
  useShuffleQueue: () => ({ startShuffle: jest.fn() }),
}));

// The TV button's focus animation reaches the inactivity chain; the press
// and the disabled prop are what is under test.
jest.mock("@/components/tv/hooks/useTVFocusAnimation", () => ({
  useTVFocusAnimation: () => ({
    focused: false,
    handleFocus: () => {},
    handleBlur: () => {},
    animatedStyle: {},
  }),
}));
jest.mock("@/components/series/TVSeriesHeader", () => ({
  TVSeriesHeader: () => null,
}));
jest.mock("@/components/series/TVEpisodeList", () => ({
  TVEpisodeList: () => null,
}));
jest.mock("@/components/TVSimilarItems", () => ({
  TVSimilarItems: () => null,
}));
jest.mock("@/components/tv/TVCastCrewText", () => ({
  TVCastCrewText: () => null,
}));
jest.mock("@/components/tv/TVFavoriteButton", () => ({
  TVFavoriteButton: () => null,
}));
jest.mock("@/components/common/ItemImage", () => ({ ItemImage: () => null }));
// SeasonPicker is imported for its seasonIndexAtom only; its syncplay button
// reaches the native player module.
jest.mock("@/components/syncplay/SyncPlayQueueButton", () => ({
  SyncPlayQueueButton: () => null,
}));
jest.mock(
  "react-native-reanimated",
  () => jest.requireActual("@/test-utils/reanimated").reanimatedModule,
);

// react-test-renderer has no native view behind TVFocusGuideView.
const RN = jest.requireActual("react-native");
Object.defineProperty(RN, "TVFocusGuideView", {
  value: RN.View,
  configurable: true,
});

const SERIES = {
  Id: "series-1",
  Type: "Series",
  Name: "Show",
} as never;

const renderPage = async (store: ReturnType<typeof createStore>) =>
  render(
    <QueryWrapper>
      <JotaiProvider store={store}>
        <TVSeriesPage item={SERIES} allEpisodes={[]} />
      </JotaiProvider>
    </QueryWrapper>,
  );

beforeEach(() => {
  mockRequestMore = undefined;
});

afterEach(() => {
  setExpoRouterFocused(true);
  jest.useRealTimers();
});

describe("TVSeriesPage Request more", () => {
  test("renders the action and forwards its press", async () => {
    mockRequestMore = jest.fn();
    const store = createStore();

    await renderPage(store);
    await fireEvent.press(await screen.findByText("seerr.request_more"));

    expect(mockRequestMore).toHaveBeenCalledTimes(1);
  });

  test("renders no action while the hook offers none", async () => {
    const store = createStore();

    await renderPage(store);

    expect(screen.queryByText("seerr.request_more")).toBeNull();
  });

  // A season modal sits on top: pressing anything under it must not reach
  // the page's buttons.
  test("is disabled while the season modal is open", async () => {
    mockRequestMore = jest.fn();
    const store = createStore();
    store.set(tvSeriesSeasonModalAtom, {
      seasons: [],
      selectedSeasonIndex: 1,
      itemId: "series-1",
      onSeasonSelect: () => {},
    });

    await renderPage(store);
    await fireEvent.press(await screen.findByText("seerr.request_more"));

    expect(mockRequestMore).not.toHaveBeenCalled();
  });
});

describe("TVSeriesPage polling", () => {
  const stubSeriesApi = () => {
    const api = makeApi();
    api.mock.onGet(/\/Shows\/series-1\/Seasons/).reply(200, {
      Items: [
        { Id: "season-1", Type: "Season", Name: "Season 1", IndexNumber: 1 },
      ],
    });
    api.mock.onGet(/\/Shows\/series-1\/Episodes/).reply(200, { Items: [] });
    return api;
  };

  const pollingStore = (api: ReturnType<typeof makeApi>) => {
    const store = createStore();
    store.set(apiAtom, api);
    store.set(userAtom, { Id: "user-1" });
    return store;
  };

  test("pauses while unfocused and resumes when focused", async () => {
    jest.useFakeTimers({ doNotFake: ["performance"] });
    const api = stubSeriesApi();

    await renderPage(pollingStore(api));
    await waitFor(() => expect(api.mock.history.get).toHaveLength(2));

    await act(async () => {
      setExpoRouterFocused(false);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(120_000);
    });
    expect(api.mock.history.get).toHaveLength(2);

    await act(async () => {
      setExpoRouterFocused(true);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    expect(api.mock.history.get).toHaveLength(4);
  });

  test("pauses while the native player is presented and resumes when it closes", async () => {
    jest.useFakeTimers({ doNotFake: ["performance"] });
    const api = stubSeriesApi();
    const store = pollingStore(api);
    store.set(nativePlayerActiveAtom, true);

    await renderPage(store);
    await waitFor(() => expect(api.mock.history.get).toHaveLength(2));

    await act(async () => {
      await jest.advanceTimersByTimeAsync(120_000);
    });
    expect(api.mock.history.get).toHaveLength(2);

    await act(async () => {
      store.set(nativePlayerActiveAtom, false);
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    expect(api.mock.history.get).toHaveLength(4);
  });
});
