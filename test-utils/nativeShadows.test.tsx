import { render, screen } from "@testing-library/react-native";
import { View } from "react-native";
import { activeShadowOwners, inefficientShadowOwners } from "./nativeShadows";

const glow = { shadowOpacity: 0.3, shadowColor: "white" };

test("an opaque child cannot supply its wrapper's shadow path", async () => {
  await render(
    <View testID='wrapper' style={glow}>
      <View style={[glow, { backgroundColor: "#fff" }]} />
    </View>,
  );
  expect(activeShadowOwners()).toHaveLength(2);
  expect(inefficientShadowOwners()).toEqual([screen.getByTestId("wrapper")]);
});

test("checks the requested subtree including its root when shadow color is omitted", async () => {
  await render(
    <View style={glow}>
      <View testID='card' style={{ shadowOpacity: 0.2 }} />
    </View>,
  );
  const card = screen.getByTestId("card");
  expect(inefficientShadowOwners(card)).toEqual([card]);
});

test.each([
  ["transparent", true],
  ["rgba(255, 255, 255, 0.9)", true],
  ["#fff8", true],
  ["#fffffffe", true],
  ["#ffffffff", false],
  ["#1a1a1a", false],
  ["black", false],
  ["rgba(0, 0, 0, 1)", false],
] as const)(
  "uses the final background %s after flattening styles",
  async (backgroundColor, inefficient) => {
    await render(
      <View
        style={[glow, { backgroundColor: "white" }, [{ backgroundColor }]]}
      />,
    );
    expect(inefficientShadowOwners()).toHaveLength(inefficient ? 1 : 0);
  },
);

test("ignores inactive shadows and uses the owner's background even under a hidden parent", async () => {
  await render(
    <View style={{ opacity: 0 }}>
      <View style={[glow, { shadowOpacity: 0 }]} />
      <View style={[glow, { shadowColor: "transparent" }]} />
      <View style={[glow, { shadowColor: "#00000000" }]} />
      <View
        testID='visible-color'
        style={[glow, { shadowColor: "rgba(0,0,0,0.2)" }]}
      />
    </View>,
  );
  expect(inefficientShadowOwners()).toEqual([
    screen.getByTestId("visible-color"),
  ]);
});
