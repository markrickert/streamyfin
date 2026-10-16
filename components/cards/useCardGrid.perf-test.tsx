import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList } from "@shopify/flash-list";
import { act, fireEvent, screen } from "@testing-library/react-native";
import React, { useState } from "react";
import { Button, View } from "react-native";
import { measureRenders } from "reassure";
import { useCardGrid } from "@/components/cards/useCardGrid";

// FlashList measures natively; its Jest setup stubs the measurements.
require("@shopify/flash-list/jestSetup");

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
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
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
  };
});
jest.mock("expo-router", () => ({ useSegments: () => ["(auth)", "(tabs)"] }));
jest.mock("@/hooks/useAppRouter", () => () => ({ push: () => {} }));
jest.mock(
  "@/components/common/ServerImage",
  () => jest.requireActual("@/test-utils/serverImage").serverImageModule,
);

const PAGE_SIZE = 36;
const TOTAL_PAGES = 10;

const createMovie = (index: number): BaseItemDto => ({
  Id: `movie-${index}`,
  Name: `Movie ${index}`,
  Type: "Movie",
  ImageTags: { Primary: `tag-${index}` },
});

const PagedGridComponent = () => {
  const [pages, setPages] = useState(1);

  const items = React.useMemo(
    () => Array.from({ length: pages * PAGE_SIZE }, (_, i) => createMovie(i)),
    [pages],
  );

  const { data, renderItem, keyExtractor } = useCardGrid({
    items,
    columns: 3,
    kind: "portrait",
  });

  return (
    <View style={{ flex: 1 }}>
      <Button
        testID='load-next-page'
        title={`Pages: ${pages}`}
        onPress={() => setPages((p) => Math.min(p + 1, TOTAL_PAGES))}
      />
      <FlashList
        data={data}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
      />
    </View>
  );
};

describe("CardGrid Performance", () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ["performance"] });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("the library grid loads 10 pages", async () => {
    await measureRenders(<PagedGridComponent />, {
      scenario: async () => {
        await screen.findByText("Movie 0");
        for (let i = 1; i < TOTAL_PAGES; i++) {
          await fireEvent.press(screen.getByTestId("load-next-page"));
          await act(async () => {});
        }
        await screen.findByText(`Movie ${TOTAL_PAGES * PAGE_SIZE - 1}`);
      },
    });
  }, 60_000);
});
