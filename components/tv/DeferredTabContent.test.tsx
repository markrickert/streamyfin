import { act, render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { DeferredTabContent } from "./DeferredTabContent";

let mockFocused = false;
jest.mock("expo-router", () => ({ useIsFocused: () => mockFocused }));
jest.mock("@/components/Loader", () => {
  const { View } = require("react-native");
  const { createElement } = require("react");
  return { Loader: () => createElement(View, { testID: "loader" }) };
});

const Page = () => <Text>the page</Text>;

beforeEach(() => {
  jest.useFakeTimers();
  mockFocused = false;
});

afterEach(() => {
  jest.useRealTimers();
});

test("renders nothing for a tab that has not been opened", async () => {
  await render(
    <DeferredTabContent>
      <Page />
    </DeferredTabContent>,
  );

  expect(screen.queryByText("the page")).toBeNull();
  expect(screen.queryByTestId("loader")).toBeNull();
});

test("draws a spinner on the first visit, then the page", async () => {
  mockFocused = true;
  await render(
    <DeferredTabContent>
      <Page />
    </DeferredTabContent>,
  );

  expect(screen.getByTestId("loader")).toBeTruthy();
  expect(screen.queryByText("the page")).toBeNull();

  await act(async () => {
    jest.advanceTimersByTime(100);
  });

  expect(screen.getByText("the page")).toBeTruthy();
  expect(screen.queryByTestId("loader")).toBeNull();
});

test("keeps the page when the tab loses focus", async () => {
  mockFocused = true;
  const view = await render(
    <DeferredTabContent>
      <Page />
    </DeferredTabContent>,
  );
  await act(async () => {
    jest.advanceTimersByTime(100);
  });

  mockFocused = false;
  await view.rerender(
    <DeferredTabContent>
      <Page />
    </DeferredTabContent>,
  );

  // Frozen, not unmounted: hidden, with its state.
  expect(
    screen.getByText("the page", { includeHiddenElements: true }),
  ).toBeTruthy();
});

test("waits for what the page reads before mounting it", async () => {
  mockFocused = true;
  let finish = () => {};
  const prepare = () => new Promise<void>((resolve) => (finish = resolve));
  await render(
    <DeferredTabContent prepare={prepare}>
      <Page />
    </DeferredTabContent>,
  );

  await act(async () => {
    jest.advanceTimersByTime(100);
  });
  expect(screen.queryByText("the page")).toBeNull();

  await act(async () => {
    finish();
    jest.advanceTimersByTime(100);
  });
  expect(screen.getByText("the page")).toBeTruthy();
});

test("mounts the page anyway when what it reads is slow", async () => {
  mockFocused = true;
  await render(
    <DeferredTabContent prepare={() => new Promise(() => {})}>
      <Page />
    </DeferredTabContent>,
  );

  await act(async () => {
    jest.advanceTimersByTime(2100);
  });

  expect(screen.getByText("the page")).toBeTruthy();
});
