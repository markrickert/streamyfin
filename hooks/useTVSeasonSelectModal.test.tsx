import { fireEvent, render, screen } from "@testing-library/react-native";
import { Provider } from "jotai";
import TVSeasonSelectModalPage from "@/app/(auth)/tv-season-select-modal";
import {
  activeShadowOwners,
  inefficientShadowOwners,
} from "@/test-utils/nativeShadows";
import { tvSeasonSelectModalAtom } from "@/utils/atoms/tvSeasonSelectModal";
import type { TvDetails } from "@/utils/seerr/types";
import { store } from "@/utils/store";

jest.mock("@/components/tv", () => ({ TVButton: () => null }));
jest.mock("@/hooks/useAppRouter", () => () => ({}));
jest.mock("@/hooks/useSeerr", () => ({ useSeerr: () => ({}) }));
jest.mock("@/hooks/useTVRequestModal", () => ({
  useTVRequestModal: () => ({}),
}));
jest.mock(
  "@/providers/InactivityProvider",
  () => jest.requireActual("@/test-utils/stubModules").inactivityModule,
);
jest.mock(
  "@/constants/TVTypography",
  () => jest.requireActual("@/test-utils/stubModules").emptyTVTypographyModule,
);
jest.mock("@/hooks/useSeerrSeasonRequest", () => ({
  useSeerrSeasonRequest: () => ({
    partial: true,
    rows: [1, 2, 3].map((seasonNumber) => ({
      seasonNumber,
      episodeCount: 5,
      locked: seasonNumber === 3,
    })),
    unrequested: [1, 2],
    selected: [1],
    roomForOneMore: true,
    remaining: 5,
  }),
}));

test("only the focused season casts a shadow, including with selected and locked rows", async () => {
  store.set(tvSeasonSelectModalAtom, {
    title: "Series",
    mediaId: 1,
    series: { id: 1 } as TvDetails,
    hasAdvancedRequestPermission: false,
    onRequested: jest.fn(),
  });
  await render(
    <Provider store={store}>
      <TVSeasonSelectModalPage />
    </Provider>,
  );
  const cards = screen
    .getAllByText("seerr.season_number")
    .map((title) => title.parent);
  expect(cards).toHaveLength(3);
  expect(activeShadowOwners()).toHaveLength(0);
  const first = screen.getAllByText("seerr.season_number")[0];
  await fireEvent(first, "focus");
  expect(activeShadowOwners()).toEqual([cards[0]]);
  expect(inefficientShadowOwners()).toHaveLength(0);
  expect(cards[0]).toHaveStyle({
    shadowOpacity: 0.2,
    backgroundColor: "#FFFFFF",
  });
  await fireEvent(first, "blur");
  expect(cards[0]).toHaveStyle({ shadowOpacity: 0 });
  expect(activeShadowOwners()).toHaveLength(0);
});
