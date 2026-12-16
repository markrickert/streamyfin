import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { TVFocusableProgressBar } from "./TVFocusableProgressBar";

jest.mock(
  "react-native-reanimated",
  () => jest.requireActual("@/test-utils/reanimated").reanimatedModule,
);
jest.mock(
  "@/providers/InactivityProvider",
  () => jest.requireActual("@/test-utils/stubModules").inactivityModule,
);

function SeekBar() {
  return (
    <TVFocusableProgressBar
      progress={useSharedValue(25)}
      max={useSharedValue(100)}
      cacheProgress={useSharedValue(50)}
      chapterPositions={[75]}
    />
  );
}

test("focus brightens the track without casting a shadow over playback", async () => {
  await render(<SeekBar />);
  const track = screen.container.queryAll(
    (node) =>
      StyleSheet.flatten(node.props.style)?.backgroundColor ===
      "rgba(255,255,255,0.2)",
  )[0];
  await fireEvent(track, "focus");
  expect(track).toHaveStyle({ backgroundColor: "rgba(255,255,255,0.35)" });
  expect(
    screen.container.queryAll(
      (node) => StyleSheet.flatten(node.props.style)?.shadowOpacity > 0,
    ),
  ).toHaveLength(0);
  const styles = screen.container
    .queryAll(() => true)
    .map((node) => StyleSheet.flatten(node.props.style));
  expect(styles).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ width: "25%" }),
      expect.objectContaining({ width: "50%" }),
      expect.objectContaining({ left: "75%" }),
    ]),
  );
  await fireEvent(track, "blur");
  expect(track).toHaveStyle({ backgroundColor: "rgba(255,255,255,0.2)" });
});
