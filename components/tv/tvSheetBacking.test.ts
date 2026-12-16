import { TV_PANEL_BACKING, TVSurfaceColors } from "@/constants/Colors";
import { stubReactNative } from "@/test-utils/reactNative";
import { tvSheetBacking } from "./tvSheetBacking";

test("sheets have a backing on both TVs, with stronger dimming on Android", () => {
  stubReactNative({ OS: "android", isTV: true });
  expect(tvSheetBacking()).toEqual({ backgroundColor: TV_PANEL_BACKING });
  stubReactNative({ OS: "ios", isTV: true });
  expect(tvSheetBacking()).toEqual({ backgroundColor: TVSurfaceColors.sheet });
});
