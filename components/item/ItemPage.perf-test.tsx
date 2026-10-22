import { QueryClientProvider } from "@tanstack/react-query";
import { act, screen } from "@testing-library/react-native";
import { getDefaultStore } from "jotai";
import { type ReactNode, useState } from "react";
import { measureRenders } from "reassure";
import { apiAtom } from "@/providers/JellyfinProvider";
import { makeItems } from "@/test-utils/baseItems";
import { usePerfQueryClient } from "@/test-utils/queryWrapper";
import { stubReactNative } from "@/test-utils/reactNative";
import { itemPageQueryKey } from "@/utils/jellyfin/itemFields";

jest.mock("expo-router", () => ({
  ...jest.requireActual("@/test-utils/expoRouter").expoRouterModule,
  useLocalSearchParams: () => ({ id: "movie-1" }),
}));
// The page imports the platform-resolved ItemContent, which Jest resolves to
// the phone one. This measures the TV content the Apple TV mounts.
jest.mock("@/components/ItemContent", () => ({
  ItemContent: jest.requireActual("@/components/ItemContent.tv").ItemContentTV,
}));

// Playing, the modals and SyncPlay reach the native player and other screens;
// nothing this scenario measures.
jest.mock("@/hooks/usePlayMedia", () => ({ usePlayMedia: () => jest.fn() }));
jest.mock("@/hooks/useTVOptionModal", () => ({
  useTVOptionModal: () => ({ showOptions: jest.fn() }),
}));
jest.mock("@/hooks/useTVSubtitleModal", () => ({
  useTVSubtitleModal: () => ({ showSubtitleModal: jest.fn() }),
}));
jest.mock(
  "@/hooks/useTVItemActionModal",
  () =>
    jest.requireActual("@/test-utils/tvItemActionModal")
      .tvItemActionModalModule,
);
jest.mock("@/hooks/useTVThemeMusic", () => ({ useTVThemeMusic: () => {} }));
jest.mock("@/providers/SyncPlayProvider", () => ({
  useSyncPlay: () => ({ enabled: false }),
}));
jest.mock("@/providers/DownloadProvider", () => ({
  useDownload: () => ({ getDownloadedItemById: () => undefined }),
}));
jest.mock("@/components/syncplay/TVSyncPlayButton", () => ({
  TVSyncPlayButton: () => null,
}));

jest.mock(
  "@/providers/NetworkStatusProvider",
  () => jest.requireActual("@/test-utils/appProviders").networkStatusModule,
);

// Jest has no idle callbacks; a timer stands for the idle moment, which the
// scenario then advances.
globalThis.requestIdleCallback = ((task: () => void) =>
  setTimeout(task, 0) as unknown as number) as typeof requestIdleCallback;
globalThis.cancelIdleCallback = ((handle: number) =>
  clearTimeout(handle)) as typeof cancelIdleCallback;

stubReactNative({ isTV: true });

const ItemPage =
  require("@/app/(auth)/(tabs)/(home,libraries,search,favorites,watchlists)/items/page").default;

const movie = { ...makeItems(1)[0], Id: "movie-1", Name: "Opened movie" };

// What a poster card hands the page when it is pressed: the item it holds,
// stale, so the page still refetches the full one.
const SeededQuery = ({ children }: { children: ReactNode }) => {
  const client = usePerfQueryClient();
  useState(() =>
    client.setQueryData(itemPageQueryKey(movie.Id), movie, { updatedAt: 0 }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

test("opening an item from a poster card, until its content has mounted", async () => {
  await measureRenders(<ItemPage />, {
    wrapper: SeededQuery,
    beforeEach: () => {
      const api = getDefaultStore().get(apiAtom) as unknown as {
        mock: import("axios-mock-adapter");
      };
      api.mock.reset();
      api.mock
        .onGet(/\/Items/)
        .reply(200, { Items: [movie], TotalRecordCount: 1 });
    },
    scenario: async () => {
      // The first frame is the skeleton; the content follows once the screen
      // is up, which the stand-in above schedules on a timer.
      await act(async () => {
        await jest.runOnlyPendingTimersAsync();
      });
      await screen.findByText("Opened movie");
    },
  });
});
