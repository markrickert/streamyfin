import { Animated, type ColorValue, StyleSheet } from "react-native";

interface Props {
  opacity?: Animated.Value;
  color?: ColorValue;
}

export const TVSheetBackdrop = ({
  opacity,
  color = "rgba(0, 0, 0, 0.5)",
}: Props) => (
  <Animated.View
    pointerEvents='none'
    style={[StyleSheet.absoluteFill, { backgroundColor: color, opacity }]}
  />
);
