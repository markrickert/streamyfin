import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { trackBlurViews } from "@/test-utils/stubModules";
import { TVOptionButton } from "./TVOptionButton";

jest.mock(
  "@/providers/InactivityProvider",
  () => jest.requireActual("@/test-utils/stubModules").inactivityModule,
);
jest.mock(
  "@/constants/TVTypography",
  () => jest.requireActual("@/test-utils/stubModules").emptyTVTypographyModule,
);

test("focus keeps the label and value mounted without recreating a blur", async () => {
  const blur = trackBlurViews();
  const press = jest.fn();
  await render(
    <TVOptionButton
      label='Audio'
      value='French'
      maxWidth={200}
      onPress={press}
    />,
  );
  const label = screen.getByText("Audio");
  const value = screen.getByText("French");
  const button = screen.container.queryAll(
    (node) => typeof node.props.onFocus === "function",
  )[0];
  await fireEvent(button, "focus");
  expect(screen.getByText("Audio")).toBe(label);
  expect(screen.getByText("French")).toBe(value);
  expect(value.parent).toHaveStyle({
    backgroundColor: "#fff",
    maxWidth: 200,
    borderWidth: StyleSheet.hairlineWidth,
  });
  await fireEvent.press(button);
  expect(press).toHaveBeenCalledTimes(1);
  await fireEvent(button, "blur");
  expect(screen.getByText("French")).toBe(value);
  expect(value.parent).toHaveStyle({
    maxWidth: 200,
    borderWidth: StyleSheet.hairlineWidth,
  });
  expect(blur).not.toHaveBeenCalled();
});
