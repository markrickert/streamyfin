import { StyleSheet } from "react-native";
import { TVSurfaceColors } from "@/constants/Colors";

const edge = {
  borderWidth: StyleSheet.hairlineWidth,
  borderColor: TVSurfaceColors.edge,
};

export const TVSurfaceStyles = StyleSheet.create({
  glass: { ...edge, backgroundColor: TVSurfaceColors.glass },
  playback: { ...edge, backgroundColor: TVSurfaceColors.playback },
});
