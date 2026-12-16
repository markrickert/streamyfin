import { screen } from "@testing-library/react-native";
import { type ColorValue, processColor, StyleSheet } from "react-native";
import type { TestInstance } from "test-renderer";

// React Native normalizes static colors to ARGB. Dynamic colors can only
// be resolved on the device.
const alpha = (color: ColorValue) => {
  const argb = processColor(color);
  return typeof argb === "number" ? argb >>> 24 : undefined;
};

export const activeShadowOwners = (root: TestInstance = screen.container) =>
  root.queryAll(
    (node) => {
      const style = StyleSheet.flatten(node.props.style);
      return style?.shadowOpacity > 0 && alpha(style.shadowColor) !== 0;
    },
    { includeSelf: true },
  );

/**
 * Fabric calculates a shadow path from the owner's own opaque background.
 * An opaque child cannot supply it. Skip backgrounds with unknown alpha.
 */
export const inefficientShadowOwners = (
  root: TestInstance = screen.container,
) =>
  activeShadowOwners(root).filter((node) => {
    const { backgroundColor } = StyleSheet.flatten(node.props.style);
    if (backgroundColor == null) return true;
    const opacity = alpha(backgroundColor);
    return opacity !== undefined && opacity < 255;
  });
