import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Provider } from "jotai";
import { StyleSheet } from "react-native";
import TVOptionModal from "@/app/(auth)/tv-option-modal";
import { TVLibrarySheet } from "@/components/library/TVLibrarySheet";
import { TVOptionSelector } from "@/components/tv/TVOptionSelector";
import { TVSheetTiming } from "@/constants/TVSheet";
import {
  sheetCardStyle as cardStyle,
  sheetList,
} from "@/test-utils/tvSheetLayout";
import { settingsAtom, TVTypographyScale } from "@/utils/atoms/settings";
import { tvOptionModalAtom } from "@/utils/atoms/tvOptionModal";
import { scaleSize } from "@/utils/scaleSize";
import { store } from "@/utils/store";

jest.mock("@/providers/JellyfinProvider", () =>
  jest.requireActual("@/test-utils/realSessionAtoms"),
);
jest.mock("@/components/tv", () => ({
  TVOptionCard: jest.requireActual("@/components/tv/TVOptionCard").TVOptionCard,
}));
jest.mock(
  "@/providers/InactivityProvider",
  () => jest.requireActual("@/test-utils/stubModules").inactivityModule,
);
jest.mock("@expo/vector-icons", () =>
  jest.requireActual("@/test-utils/tvSheetLayout").sheetIconsModule(),
);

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

const openOptionSheet = async () => {
  const view = await render(
    <Provider store={store}>
      <TVOptionModal />
    </Provider>,
  );
  await act(async () => jest.advanceTimersByTime(TVSheetTiming.contentDelayMs));
  return view;
};

test.each(Object.values(TVTypographyScale))(
  "reserves four label lines and a subtitle at text size %s",
  async (tvTypographyScale) => {
    store.set(settingsAtom, { tvTypographyScale });
    const select = jest.fn();
    store.set(tvOptionModalAtom, { title: "Audio", options, onSelect: select });
    await openOptionSheet();
    const text = StyleSheet.flatten(
      screen.getByText(options[0].label).props.style,
    );
    const card = cardStyle(options[0].label);
    // Even without leading or padding, five text lines need five font heights.
    // Keep this lower bound independent of the explicit line-height policy.
    expect(card.height).toBeGreaterThanOrEqual(text.fontSize * 5);
    const subtitle = screen.getByText("Additional detail");
    const subtitleStyle = StyleSheet.flatten(subtitle.props.style);
    expect(screen.getByText(options[0].label).props).toMatchObject({
      numberOfLines: 4,
      ellipsizeMode: "tail",
    });
    expect(subtitle.props).toMatchObject({
      numberOfLines: 1,
      ellipsizeMode: "tail",
    });
    const usableHeight =
      card.height - 2 * (card.paddingVertical + card.borderWidth);
    expect(usableHeight).toBeGreaterThanOrEqual(
      4 * text.lineHeight + subtitleStyle.lineHeight + subtitleStyle.marginTop,
    );
    await fireEvent(screen.getByText(options[0].label), "focus");
    expect(cardStyle(options[0].label)).toMatchObject({
      width: card.width,
      height: card.height,
    });
    expect(
      StyleSheet.flatten(screen.getByLabelText("checkmark").props.style)
        .opacity,
    ).toBe(0);
    await fireEvent(screen.getByText(options[0].label), "blur");
    expect(
      StyleSheet.flatten(screen.getByLabelText("checkmark").props.style)
        .opacity,
    ).toBe(1);
    expect(card.height).toBe(cardStyle("Short").height);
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
  const route = await openOptionSheet();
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
  expect(inline.height).toBe(routed.height);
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
  await openOptionSheet();
  const list = sheetList("Option 40");
  const gap = StyleSheet.flatten(list.props.contentContainerStyle).gap;
  const width = cardStyle("Option 40").width;
  expect(list.props.initialScrollIndex).toBe(40);
  expect(list.props.getItemLayout(manyOptions, 40)).toEqual({
    index: 40,
    length: width + gap,
    offset: 40 * (width + gap),
  });
});

test("selected letter cards leave room for a wide glyph and their indicator", async () => {
  store.set(settingsAtom, { tvTypographyScale: TVTypographyScale.ExtraLarge });
  await render(
    <Provider store={store}>
      <TVLibrarySheet
        placement='bottom'
        onClose={jest.fn()}
        sheet={{
          title: "Letters",
          groups: [
            {
              key: "letters",
              label: "Letters",
              summary: "W",
              compact: true,
              options: [
                { label: "W", value: "W", selected: true },
                { label: "X", value: "X", selected: false },
              ],
              onSelect: jest.fn(),
            },
          ],
        }}
      />
    </Provider>,
  );
  const card = cardStyle("W");
  const icon = StyleSheet.flatten(
    screen.getByLabelText("checkmark").props.style,
  );
  const font = StyleSheet.flatten(screen.getByText("W").props.style).fontSize;
  expect(
    card.width -
      2 * (card.paddingHorizontal + card.borderWidth) -
      icon.width -
      icon.marginLeft,
  ).toBeGreaterThanOrEqual(font);
  expect(cardStyle("X").width).toBe(card.width);
  await fireEvent(screen.getByText("W"), "focus");
  expect(cardStyle("W").width).toBe(card.width);
});

test("right-side library scrolling uses the enlarged card height", async () => {
  store.set(settingsAtom, { tvTypographyScale: TVTypographyScale.ExtraLarge });
  const items = Array.from({ length: 80 }, (_, index) => ({
    label: `Language ${index}`,
    value: String(index),
    selected: index === 40,
  }));
  await render(
    <Provider store={store}>
      <TVLibrarySheet
        placement='right'
        onClose={jest.fn()}
        sheet={{
          title: "Languages",
          groups: [
            {
              key: "languages",
              label: "Languages",
              summary: "Language 40",
              options: items,
              onSelect: jest.fn(),
            },
          ],
        }}
      />
    </Provider>,
  );
  const list = sheetList("Language 40");
  const gap = StyleSheet.flatten(list.props.contentContainerStyle).gap;
  const height = cardStyle("Language 40").height;
  expect(list.props.getItemLayout(items, 40)).toEqual({
    index: 40,
    length: height + gap,
    offset: 40 * (height + gap),
  });
});

test("a full alphabet remains reachable in the right panel at the largest text size", async () => {
  store.set(settingsAtom, { tvTypographyScale: TVTypographyScale.ExtraLarge });
  const select = jest.fn();
  const alphabet = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (label) => ({
    label,
    value: label,
    selected: label === "A",
  }));
  await render(
    <Provider store={store}>
      <TVLibrarySheet
        placement='right'
        onClose={jest.fn()}
        sheet={{
          title: "Letters",
          groups: [
            {
              key: "letters",
              label: "Letters",
              summary: "A",
              compact: true,
              options: alphabet,
              onSelect: select,
            },
          ],
        }}
      />
    </Provider>,
  );
  let container = screen.getByText("Z").parent;
  while (container && !container.props.contentContainerStyle)
    container = container.parent;
  expect(container).not.toBeNull();
  expect(container?.props.horizontal).toBe(false);
  await fireEvent.press(screen.getByText("Z"));
  expect(select).toHaveBeenCalledWith("Z");
});

test("preserves caller-supplied card dimensions in routed sheets", async () => {
  store.set(tvOptionModalAtom, {
    title: "Folders",
    options,
    onSelect: jest.fn(),
    cardWidth: 320,
    cardHeight: 300,
  });
  await openOptionSheet();
  expect(cardStyle("Short")).toMatchObject({
    width: scaleSize(320),
    height: scaleSize(300),
  });
});
