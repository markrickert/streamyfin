import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react-native";
import type MockAdapter from "axios-mock-adapter";
import { getDefaultStore } from "jotai";
import { stubReactNative } from "@/test-utils/reactNative";
import { itemPageQueryKey } from "@/utils/jellyfin/itemFields";

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: "movie-1" }),
}));
jest.mock(
  "react-native-mmkv",
  () => jest.requireActual("@/test-utils/mmkv").mmkvModule,
);
jest.mock(
  "react-native-reanimated",
  () => jest.requireActual("@/test-utils/reanimated").reanimatedModule,
);
jest.mock(
  "@/providers/JellyfinProvider",
  () =>
    jest.requireActual("@/test-utils/jellyfinProvider").jellyfinProviderModule,
);
jest.mock("@/providers/DownloadProvider", () => ({
  useDownload: () => ({ getDownloadedItemById: () => undefined }),
}));
jest.mock("@/components/ItemContent", () => {
  const { View } = jest.requireActual("react-native");
  return { ItemContent: () => <View testID='item-content' /> };
});
jest.mock("@/components/ItemContentSkeleton.tv", () => {
  const { View } = jest.requireActual("react-native");
  return { ItemContentSkeletonTV: () => <View testID='item-skeleton' /> };
});

stubReactNative({ isTV: true });
require("@/i18n");

// The route sits under app/, so this spec lives with the logic it uses. A
// module that reads Platform when it loads is required after the stub.
const ItemPage =
  require("@/app/(auth)/(tabs)/(home,libraries,search,favorites,watchlists)/items/page").default;

const movie = { Id: "movie-1", Type: "Movie", Name: "Seeded movie" };
const seededKey = itemPageQueryKey("movie-1");

const clients: QueryClient[] = [];

// Holds the moment the screen is up, so a spec can look at the frame before it.
let screenIsUp: () => void = () => {};

const answerItems = (items: object[]) => {
  const api = getDefaultStore().get(
    jest.requireMock("@/providers/JellyfinProvider").apiAtom,
  ) as { mock: MockAdapter };
  api.mock.reset();
  api.mock
    .onGet(/\/Items/)
    .reply(200, { Items: items, TotalRecordCount: items.length });
};

beforeEach(() => {
  // The refetch of a seeded item must succeed, or the page shows its error.
  answerItems([movie]);
  globalThis.requestIdleCallback = ((task: () => void) => {
    screenIsUp = task;
    return 1;
  }) as typeof requestIdleCallback;
  globalThis.cancelIdleCallback = () => {};
});

afterEach(() => {
  for (const client of clients.splice(0)) client.clear();
});

const renderPage = async (seed = true, settle = true) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  if (seed) client.setQueryData(seededKey, movie, { updatedAt: 0 });
  await render(
    <QueryClientProvider client={client}>
      <ItemPage />
    </QueryClientProvider>,
  );
  // Let the refetch land inside the test, not after it.
  if (settle) await waitFor(() => expect(client.isFetching()).toBe(0));
};

// A push is only as fast as the first frame of the screen it opens. On TV
// the content tree takes over a second to mount on an Apple TV HD, so it must
// follow the first frame instead of being part of it.
describe("TV item page", () => {
  test("the first frame is the skeleton, even when the item is already known", async () => {
    await renderPage();

    expect(screen.getByTestId("item-skeleton")).toBeTruthy();
    expect(screen.queryByTestId("item-content")).toBeNull();
  });

  test("mounts the content once the screen is up", async () => {
    await renderPage();

    await act(async () => screenIsUp());

    expect(await screen.findByTestId("item-content")).toBeTruthy();
    expect(screen.queryByTestId("item-skeleton")).toBeNull();
  });

  // The key the card seeds must be the one the page queries under, or the page
  // waits for the network and the seed buys nothing.
  test("draws the seeded item without waiting for the refetch", async () => {
    const api = getDefaultStore().get(
      jest.requireMock("@/providers/JellyfinProvider").apiAtom,
    ) as { mock: MockAdapter };
    api.mock.onGet(/\/Items/).reply(() => new Promise(() => {}));
    await renderPage(true, false);

    await act(async () => screenIsUp());

    expect(await screen.findByTestId("item-content")).toBeTruthy();
  });

  test("keeps the skeleton while there is no item to draw", async () => {
    answerItems([]);
    await renderPage(false);
    await act(async () => screenIsUp());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(screen.getByTestId("item-skeleton")).toBeTruthy();
    expect(screen.queryByTestId("item-content")).toBeNull();
  });
});
