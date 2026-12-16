import { fireEvent, render, screen } from "@testing-library/react-native";
import { trackBlurViews } from "@/test-utils/stubModules";
import { TVNextEpisodeCountdown } from "./TVNextEpisodeCountdown";

jest.mock(
  "react-native-reanimated",
  () => jest.requireActual("@/test-utils/reanimated").reanimatedModule,
);
jest.mock(
  "@/providers/InactivityProvider",
  () => jest.requireActual("@/test-utils/stubModules").inactivityModule,
);
jest.mock(
  "@/constants/TVTypography",
  () => jest.requireActual("@/test-utils/stubModules").emptyTVTypographyModule,
);

test.each(["Episode", "Movie"] as const)(
  "shows the next %s over video without a live blur",
  async (Type) => {
    const blur = trackBlurViews();
    const onPlayNext = jest.fn();
    const onFinish = jest.fn();
    const card = (show: boolean, isPlaying: boolean) => (
      <TVNextEpisodeCountdown
        nextItem={{
          Type,
          Name: "Pilot",
          SeriesName: "Series",
          ParentIndexNumber: 1,
          IndexNumber: 1,
        }}
        api={null}
        show={show}
        isPlaying={isPlaying}
        onFinish={onFinish}
        onPlayNext={onPlayNext}
      />
    );
    const { rerender } = await render(card(true, true));
    const name = Type === "Episode" ? "S1E1 - Pilot" : "Pilot";
    expect(screen.getByText(name)).toBeTruthy();
    await rerender(card(true, false));
    await fireEvent.press(screen.getByText(name));
    expect(onPlayNext).toHaveBeenCalledTimes(1);
    await rerender(card(false, false));
    expect(screen.queryByText(name)).toBeNull();
    expect(onFinish).not.toHaveBeenCalled();
    expect(blur).not.toHaveBeenCalled();
  },
);
