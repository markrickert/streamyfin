import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { scaleSize } from "@/utils/scaleSize";
import { TVOptionButton } from "./TVOptionButton";

let mockTextGrowth = 1;
jest.mock("@/constants/TVTypography", () => ({
  useScaledTVTypography: () => ({ callout: 20 }),
  useScaleWithText: () => (size: number) =>
    jest.requireActual("@/utils/scaleSize").scaleSize(size) * mockTextGrowth,
}));
// The hook only drives the focus scale; its import drags in the provider graph.
jest.mock("./hooks/useTVFocusAnimation", () => ({
  useTVFocusAnimation: () => ({
    focused: true,
    handleFocus: jest.fn(),
    handleBlur: jest.fn(),
    animatedStyle: {},
  }),
}));
jest.mock("@/hooks/useTVModalOpener", () => ({
  useTVModalOpener: ({ onPress }: { onPress: () => void }) => ({ onPress }),
}));

const maxWidth = () =>
  StyleSheet.flatten(screen.getByText("Audio").parent?.props.style).maxWidth;

// With a fixed limit, larger text left room for a dozen letters of the track.
test("the width limit grows with the text", async () => {
  const button = (
    <TVOptionButton
      label='Audio'
      value='English'
      maxWidth={280}
      onPress={() => {}}
    />
  );
  const { rerender } = await render(button);
  expect(maxWidth()).toBeCloseTo(scaleSize(280));

  mockTextGrowth = 1.4;
  await rerender(
    <TVOptionButton
      label='Audio'
      value='French'
      maxWidth={280}
      onPress={() => {}}
    />,
  );
  expect(maxWidth()).toBeCloseTo(scaleSize(280) * 1.4);
});

test("a button without a limit keeps none", async () => {
  await render(<TVOptionButton label='Audio' value='x' onPress={() => {}} />);
  expect(maxWidth()).toBeUndefined();
});
