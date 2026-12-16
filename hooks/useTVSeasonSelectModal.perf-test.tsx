import { fireEvent, screen } from "@testing-library/react-native";
import { measureRenders } from "reassure";
import TVSeasonSelectModalPage from "@/app/(auth)/tv-season-select-modal";
import { resetPerfRunState } from "@/test-utils/perfRun";
import { createPerfWrapper } from "@/test-utils/queryWrapper";
import { stubReactNative } from "@/test-utils/reactNative";
import { makeSeerrApi, makeUseSeerr, SEERR_USER } from "@/test-utils/seerr";
import { tvSeasonSelectModalAtom } from "@/utils/atoms/tvSeasonSelectModal";
import { MediaStatus, type TvDetails } from "@/utils/seerr/types";

stubReactNative({ OS: "ios", isTV: true });

jest.mock("@/hooks/useSeerr", () => ({
  ...jest.requireActual("@/hooks/useSeerr"),
  useSeerr: () => mockUseSeerr(),
}));

const mockUseSeerr = makeUseSeerr(
  makeSeerrApi(({ url }) => {
    if (url === "/api/v1/settings/public")
      return { data: { partialRequestsEnabled: true } };
    if (url === `/api/v1/user/${SEERR_USER.id}/quota`)
      return { data: { tv: { limit: 0 } } };
  }),
);

const series = {
  id: 1,
  seasons: Array.from({ length: 12 }, (_, index) => ({
    seasonNumber: index + 1,
    episodeCount: 10,
  })),
  mediaInfo: { seasons: [{ seasonNumber: 1, status: MediaStatus.AVAILABLE }] },
} as TvDetails;

test("TV season selection moves focus across a populated sheet and selects two seasons", async () => {
  const { Wrapper } = createPerfWrapper((store) => {
    store.set(tvSeasonSelectModalAtom, {
      title: "Series",
      series,
      mediaId: series.id,
      hasAdvancedRequestPermission: false,
      onRequested: jest.fn(),
    });
  });

  await measureRenders(<TVSeasonSelectModalPage />, {
    wrapper: Wrapper,
    beforeEach: resetPerfRunState,
    scenario: async () => {
      const cards = await screen.findAllByText(/^Season \d+$/);
      expect(cards).toHaveLength(series.seasons.length);
      // Season 1 is already available, so focus begins on season 2.
      for (const card of cards.slice(1)) {
        await fireEvent(card, "focus");
        expect(card.parent).toHaveStyle({ backgroundColor: "#FFFFFF" });
        if (card === cards[1] || card === cards.at(-1)) {
          await fireEvent.press(card);
        }
        await fireEvent(card, "blur");
      }
      expect(screen.getByText("Request 2 seasons")).toBeTruthy();
    },
  });
});
