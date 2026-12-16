import { fireEvent, render, screen } from "@testing-library/react-native";
import { scaleSize } from "@/utils/scaleSize";
import { TVOptionCard } from "./TVOptionCard";

jest.mock(
  "@/providers/InactivityProvider",
  () => jest.requireActual("@/test-utils/stubModules").inactivityModule,
);
jest.mock(
  "@/constants/TVTypography",
  () => jest.requireActual("@/test-utils/stubModules").emptyTVTypographyModule,
);

test.each([true, false])(
  "keeps border and checkmark space stable through focus (selected %s)",
  async (selected) => {
    await render(
      <TVOptionCard label='French' selected={selected} onPress={() => {}} />,
    );
    const row = screen.getByText("French").parent;
    const card = row?.parent;
    const button = screen.container.queryAll(
      (node) => typeof node.props.onFocus === "function",
    )[0];
    const resting = {
      borderWidth: scaleSize(2),
      borderColor: selected ? "rgba(255,255,255,0.6)" : "transparent",
    };
    expect(card).toHaveStyle(resting);
    await fireEvent(button, "focus");
    expect(card).toHaveStyle({
      borderWidth: scaleSize(2),
      borderColor: "#fff",
    });
    expect(row).toHaveStyle({ paddingLeft: selected ? scaleSize(10) : 0 });
    await fireEvent(button, "blur");
    expect(card).toHaveStyle(resting);
  },
);
