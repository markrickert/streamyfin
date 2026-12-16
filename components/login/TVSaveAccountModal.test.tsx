import { render, screen } from "@testing-library/react-native";
import { Platform, StyleSheet } from "react-native";
import { TV_PANEL_BACKING, TVSurfaceColors } from "@/constants/Colors";
import { trackBlurViews } from "@/test-utils/stubModules";
import { TVSaveAccountModal } from "./TVSaveAccountModal";

jest.mock("@/components/tv", () => ({
  TVOptionCard: () => null,
  useTVFocusAnimation: () => ({
    focused: false,
    handleFocus: () => {},
    handleBlur: () => {},
    animatedStyle: {},
  }),
}));
jest.mock("@/components/inputs/TVPinInput", () => ({ TVPinInput: () => null }));
jest.mock("@/constants/TVTypography", () => ({
  useScaledTVTypography: () => ({ heading: 30, body: 20, callout: 20 }),
}));

const renderSheet = () =>
  render(
    <TVSaveAccountModal
      visible
      onClose={() => {}}
      onSave={() => {}}
      username='someone'
    />,
  );

const panelBackground = () =>
  StyleSheet.flatten(screen.getByTestId("tv-save-account-panel").props.style)
    .backgroundColor;

// Android TV does not blur what is behind a BlurView, it only tints it: the
// sign-in form's buttons showed through the sheet (seen on a Google TV
// Streamer, 2026-11-03).
test("on Android TV the sheet draws a backing of its own over the form behind it", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  const blur = trackBlurViews();
  await renderSheet();

  expect(blur).not.toHaveBeenCalled();
  expect(panelBackground()).toBe(TV_PANEL_BACKING);
});

test("on Apple TV the sheet uses a translucent backing without live blur", async () => {
  jest.replaceProperty(Platform, "OS", "ios");
  const blur = trackBlurViews();
  await renderSheet();

  expect(blur).not.toHaveBeenCalled();
  expect(panelBackground()).toBe(TVSurfaceColors.sheet);
});
