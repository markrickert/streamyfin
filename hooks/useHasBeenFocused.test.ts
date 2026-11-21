import { renderHook } from "@testing-library/react-native";
import { useHasBeenFocused } from "./useHasBeenFocused";

let mockFocused = false;
jest.mock("expo-router", () => ({ useIsFocused: () => mockFocused }));

describe("useHasBeenFocused", () => {
  test("is false until the screen is focused", async () => {
    mockFocused = false;
    const { result } = await renderHook(() => useHasBeenFocused());

    expect(result.current).toBe(false);
  });

  test("turns true on focus and stays true after the focus is lost", async () => {
    mockFocused = false;
    const { result, rerender } = await renderHook(() => useHasBeenFocused());

    mockFocused = true;
    await rerender({});
    expect(result.current).toBe(true);

    mockFocused = false;
    await rerender({});
    expect(result.current).toBe(true);
  });
});
