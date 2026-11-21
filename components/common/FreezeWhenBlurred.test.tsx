import { render, screen } from "@testing-library/react-native";
import { Text } from "react-native";
import { FreezeWhenBlurred } from "./FreezeWhenBlurred";

let mockFocused = true;
jest.mock("expo-router", () => ({ useIsFocused: () => mockFocused }));

const Page = ({ label }: { label: string }) => (
  <FreezeWhenBlurred>
    <Text>{label}</Text>
  </FreezeWhenBlurred>
);

beforeEach(() => {
  mockFocused = true;
});

test("renders its content while focused", async () => {
  await render(<Page label='first' />);

  expect(screen.getByText("first")).toBeTruthy();
});

test("does not re-render while blurred, and catches up on focus", async () => {
  const view = await render(<Page label='first' />);

  mockFocused = false;
  await view.rerender(<Page label='second' />);
  // Frozen: the screen still shows what it last rendered.
  expect(screen.queryByText("second")).toBeNull();

  mockFocused = true;
  await view.rerender(<Page label='second' />);
  expect(screen.getByText("second")).toBeTruthy();
});
