import { render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { TabsIndexGate } from "./TabsIndexGate";

let mockSegments: string[] = ["(auth)", "(tabs)", "(home)"];
jest.mock("expo-router", () => {
  const { createElement } = require("react");
  const { Text: Label } = require("react-native");
  return {
    useSegments: () => mockSegments,
    Redirect: ({ href }: { href: string }) =>
      createElement(Label, null, `redirect:${href}`),
  };
});

let childRenders = 0;
const Child = () => {
  childRenders++;
  return <Text>tabs</Text>;
};

beforeEach(() => {
  childRenders = 0;
  mockSegments = ["(auth)", "(tabs)", "(home)"];
});

test("renders its children on a tab", async () => {
  await render(
    <TabsIndexGate>
      <Child />
    </TabsIndexGate>,
  );

  expect(screen.getByText("tabs")).toBeTruthy();
});

test("redirects Home from the tabs group's index route", async () => {
  mockSegments = ["(auth)", "(tabs)"];
  await render(
    <TabsIndexGate>
      <Child />
    </TabsIndexGate>,
  );

  expect(screen.getByText("redirect:/(auth)/(tabs)/(home)")).toBeTruthy();
  expect(screen.queryByText("tabs")).toBeNull();
});

// The layout used to subscribe to the segments, so every tab switch rebuilt
// the tab triggers. The gate re-renders on a navigation; its children do not.
test("does not re-render its children when the segments change", async () => {
  const children = <Child />;
  const view = await render(<TabsIndexGate>{children}</TabsIndexGate>);
  const before = childRenders;

  mockSegments = ["(auth)", "(tabs)", "(search)"];
  await view.rerender(<TabsIndexGate>{children}</TabsIndexGate>);

  expect(screen.getByText("tabs")).toBeTruthy();
  expect(childRenders).toBe(before);
});
