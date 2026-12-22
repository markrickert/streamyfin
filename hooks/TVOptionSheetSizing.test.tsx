import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Provider } from "jotai";
import { StyleSheet } from "react-native";
import type { TestInstance } from "test-renderer";
import TVOptionModal from "@/app/(auth)/tv-option-modal";
import { TVOptionSelector } from "@/components/tv/TVOptionSelector";
import { TVSheetTiming } from "@/constants/TVSheet";
import { settingsAtom, TVTypographyScale } from "@/utils/atoms/settings";
import { tvOptionModalAtom } from "@/utils/atoms/tvOptionModal";
import { store } from "@/utils/store";

jest.mock("@/components/tv", () => ({
  TVOptionCard: jest.requireActual("@/components/tv/TVOptionCard").TVOptionCard,
}));
jest.mock("@/providers/InactivityProvider", () => ({
  useInactivity: () => ({ resetInactivityTimer: jest.fn() }),
}));

// Observe the card's layout contract; Jest does not perform native text layout.
const cardStyle = (label: string) => {
  let node: TestInstance | null = screen.getByText(label);
  while (node) {
    const style = StyleSheet.flatten(node.props.style);
    if (style?.width && (style.height || style.minHeight)) return style;
    node = node.parent;
  }
  throw new Error(`No card around ${label}`);
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  store.set(settingsAtom, null);
  store.set(tvOptionModalAtom, null);
  jest.clearAllTimers();
  jest.useRealTimers();
});

const options = [
  {
    label: "Eine sehr lange übersetzte Auswahl mit mehreren Wörtern",
    sublabel: "Additional detail",
    value: "long",
    selected: true,
  },
  { label: "Short", value: "short", selected: false },
];

test.each(Object.values(TVTypographyScale))(
  "reserves four label lines and a subtitle at text size %s",
  async (tvTypographyScale) => {
    store.set(settingsAtom, { tvTypographyScale });
    const select = jest.fn();
    store.set(tvOptionModalAtom, { title: "Audio", options, onSelect: select });
    await render(
      <Provider store={store}>
        <TVOptionModal />
      </Provider>,
    );
    await act(async () =>
      jest.advanceTimersByTime(TVSheetTiming.contentDelayMs),
    );
    const text = StyleSheet.flatten(
      screen.getByText(options[0].label).props.style,
    );
    const card = cardStyle(options[0].label);
    // Five lines need at least five font ems even before leading and padding.
    expect(card.height ?? card.minHeight).toBeGreaterThan(text.fontSize * 5);
    expect(card.height ?? card.minHeight).toBe(
      cardStyle("Short").height ?? cardStyle("Short").minHeight,
    );
    await fireEvent.press(screen.getByText("Short"));
    expect(select).toHaveBeenCalledWith("short");
  },
);

test("inline and navigation sheets use the same default card dimensions", async () => {
  store.set(tvOptionModalAtom, {
    title: "Audio",
    options,
    onSelect: jest.fn(),
  });
  const route = await render(
    <Provider store={store}>
      <TVOptionModal />
    </Provider>,
  );
  await act(async () => jest.advanceTimersByTime(TVSheetTiming.contentDelayMs));
  const routed = cardStyle("Short");
  await route.unmount();
  await render(
    <Provider store={store}>
      <TVOptionSelector
        visible
        title='Audio'
        options={options}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    </Provider>,
  );
  const inline = cardStyle("Short");
  expect(inline.width).toBe(routed.width);
  expect(inline.height ?? inline.minHeight).toBe(
    routed.height ?? routed.minHeight,
  );
});

test("virtualized choices retain matching scroll geometry after text grows", async () => {
  store.set(settingsAtom, { tvTypographyScale: TVTypographyScale.ExtraLarge });
  const manyOptions = Array.from({ length: 80 }, (_, index) => ({
    label: `Option ${index}`,
    value: index,
    selected: index === 40,
  }));
  store.set(tvOptionModalAtom, {
    title: "Languages",
    options: manyOptions,
    onSelect: jest.fn(),
  });
  await render(
    <Provider store={store}>
      <TVOptionModal />
    </Provider>,
  );
  await act(async () => jest.advanceTimersByTime(TVSheetTiming.contentDelayMs));
  let list: TestInstance | null = screen.getByText("Option 40");
  while (list && !list.props.getItemLayout) list = list.parent;
  if (!list) throw new Error("Missing virtualized list geometry");
  const gap = StyleSheet.flatten(list.props.contentContainerStyle).gap;
  const width = cardStyle("Option 40").width;
  expect(list.props.initialScrollIndex).toBe(40);
  expect(list.props.getItemLayout(manyOptions, 40)).toEqual({
    index: 40,
    length: width + gap,
    offset: 40 * (width + gap),
  });
});
