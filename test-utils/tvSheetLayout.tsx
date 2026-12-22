import { screen } from "@testing-library/react-native";
import { StyleSheet, View, type ViewStyle } from "react-native";
import type { TestInstance } from "test-renderer";

/** Keep the icon's occupied box observable without loading a native font. */
export const sheetIconsModule = () => ({
  ...jest.requireActual("@/test-utils/vectorIconsModule"),
  Ionicons: ({
    name,
    size,
    style,
  }: {
    name: string;
    size: number;
    style?: ViewStyle;
  }) => (
    <View
      accessibilityLabel={name}
      style={[{ width: size, height: size }, style]}
    />
  ),
});

/** Observe native layout inputs, not a claim that Jest measures rendered text. */
export const sheetCardStyle = (label: string) => {
  let node: TestInstance | null = screen.getByText(label);
  while (node) {
    const style = StyleSheet.flatten(node.props.style);
    if (style?.width && (style.height || style.minHeight)) return style;
    node = node.parent;
  }
  throw new Error(`No card around ${label}`);
};

export const sheetList = (label: string) => {
  let node: TestInstance | null = screen.getByText(label);
  while (node && !node.props.getItemLayout) node = node.parent;
  if (!node) throw new Error("Missing virtualized list geometry");
  return node;
};
