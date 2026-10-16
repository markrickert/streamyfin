import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { Button, View } from "react-native";
import { measureRenders } from "reassure";
import { CardRow } from "@/components/cards/CardRow";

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
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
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
  };
});
jest.mock("expo-router", () => ({ useSegments: () => ["(auth)", "(tabs)"] }));
jest.mock("@/hooks/useAppRouter", () => () => ({ push: () => {} }));
jest.mock(
  "@/components/common/ServerImage",
  () => jest.requireActual("@/test-utils/serverImage").serverImageModule,
);

const ROW_LENGTH = 20;

const sampleItems: BaseItemDto[] = Array.from(
  { length: ROW_LENGTH },
  (_, index) => ({
    Id: `movie-${index}`,
    Name: `Movie ${index}`,
    Type: "Movie",
    ImageTags: { Primary: `tag-${index}` },
  }),
);

const ParentWithCardRow = () => {
  const [tick, setTick] = useState(0);

  return (
    <View>
      <Button
        testID='re-render-button'
        title={`Tick ${tick}`}
        onPress={() => setTick((t) => t + 1)}
      />
      <CardRow title='Latest Movies' items={sampleItems} kind='wide' />
    </View>
  );
};

describe("CardRow Performance", () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ["performance"] });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("a CardRow re-renders when its parent updates", async () => {
    await measureRenders(<ParentWithCardRow />, {
      scenario: async () => {
        await screen.findByText("Latest Movies");
        for (let i = 0; i < 5; i++) {
          await fireEvent.press(screen.getByTestId("re-render-button"));
          await act(async () => {});
        }
      },
    });
  });
});
