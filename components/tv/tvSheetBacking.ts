import { Platform } from "react-native";
import { TV_PANEL_BACKING, TVSurfaceColors } from "@/constants/Colors";

export const tvSheetBacking = () => ({
  backgroundColor:
    Platform.OS === "android" ? TV_PANEL_BACKING : TVSurfaceColors.sheet,
});
