import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet, View } from "react-native";
import {
  activeShadowOwners,
  inefficientShadowOwners,
} from "@/test-utils/nativeShadows";
import { scaleSize } from "@/utils/scaleSize";
import { TVFocusablePoster } from "./TVFocusablePoster";

test.each([12, 80])(
  "the artwork itself defines the glow with radius %i",
  async (borderRadius) => {
    await render(
      <TVFocusablePoster
        borderRadius={borderRadius}
        artworkColor='#1a1a1a'
        onPress={jest.fn()}
      >
        <View testID='art' style={{ overflow: "hidden" }} />
      </TVFocusablePoster>,
    );
    const art = screen.getByTestId("art");
    await fireEvent(art, "focus");
    expect(inefficientShadowOwners()).toHaveLength(0);
    expect(art.parent).toHaveStyle({
      backgroundColor: "#1a1a1a",
      borderRadius,
      shadowOpacity: 0.3,
    });
    await fireEvent(art, "blur");
    expect(art.parent).toHaveStyle({ shadowOpacity: 0 });
  },
);

test("a translucent card keeps the same ring through focus and blur", async () => {
  await render(
    <TVFocusablePoster borderRadius={16} onPress={jest.fn()}>
      <View testID='content' />
    </TVFocusablePoster>,
  );
  const card = screen.getByTestId("content");
  const ring = screen.container.queryAll(
    (node) =>
      StyleSheet.flatten(node.props.style)?.borderWidth === scaleSize(2),
  )[0];
  expect(ring).toHaveStyle({
    position: "absolute",
    borderColor: "transparent",
    borderRadius: 16,
  });
  await fireEvent(card, "focus");
  expect(ring).toHaveStyle({ borderColor: "#fff" });
  expect(
    StyleSheet.flatten(card.parent?.props.style)?.backgroundColor,
  ).toBeUndefined();
  expect(activeShadowOwners()).toHaveLength(0);
  await fireEvent(card, "blur");
  expect(ring).toHaveStyle({ borderColor: "transparent" });
});
