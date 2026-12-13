import { render } from "@testing-library/react-native";
import type {
  TVSettingsHandlers,
  TVSettingsOptionItem,
} from "@/components/tv/settings/TVSettingsList";
import { TVSettingsListItem } from "@/components/tv/settings/TVSettingsList";

/**
 * Pins the TVSettingsListItem memo. The screen rebuilds every descriptor on
 * each settings write, so the row must re-render only when something it
 * carries actually changed — a field the previous descriptor never had
 * included — and stay put otherwise.
 */

/** Counts the renders the option row puts out. */
const mockOptionRender = jest.fn();
jest.mock("@/components/tv/settings/TVSettingsOptionButton", () => ({
  TVSettingsOptionButton: (props: unknown) => {
    mockOptionRender(props);
    return null;
  },
}));
jest.mock("@/components/tv/settings/TVSettingsToggle", () => ({
  TVSettingsToggle: () => null,
}));
jest.mock("@/components/tv/settings/TVSettingsStepper", () => ({
  TVSettingsStepper: () => null,
}));
jest.mock("@/components/tv/settings/TVSettingsTextInput", () => ({
  TVSettingsTextInput: () => null,
}));
jest.mock("@/components/tv/settings/TVSettingsRow", () => ({
  TVSettingsRow: () => null,
}));
jest.mock("@/components/tv/settings/TVSectionHeader", () => ({
  TVSectionHeader: () => null,
}));
jest.mock("@/components/settings/TVAutoQualitySettings", () => ({
  TVAutoQualitySettings: () => null,
}));
jest.mock("@/components/tv/settings/TVCustomHeadersSection", () => ({
  TVCustomHeadersSection: () => null,
}));
jest.mock("@/components/tv/settings/TVLogoutButton", () => ({
  TVLogoutButton: () => null,
}));

const handlers: TVSettingsHandlers = {
  onPress: jest.fn(),
  onToggle: jest.fn(),
  onStep: jest.fn(),
  onCommitApiKey: jest.fn(),
};

const row = (item: TVSettingsOptionItem, disabled?: boolean) => (
  <TVSettingsListItem item={item} handlers={handlers} disabled={disabled} />
);

beforeEach(() => {
  mockOptionRender.mockClear();
});

// The mount itself renders the row twice under the concurrent root; what a
// rerender adds on top of that is what the memo decides.
const renders = () => mockOptionRender.mock.calls.length;

describe("TVSettingsListItem", () => {
  test("re-renders when the descriptor gains a field it did not have", async () => {
    const descriptor: TVSettingsOptionItem = {
      kind: "option",
      id: "row",
      label: "Row",
      value: "v",
    };
    const view = await render(row(descriptor));
    const mounted = renders();

    await view.rerender(row({ ...descriptor, disabled: true }));

    expect(renders()).toBe(mounted + 1);
  });

  test("skips re-rendering while the fields and disabled stay the same", async () => {
    const descriptor: TVSettingsOptionItem = {
      kind: "option",
      id: "row",
      label: "Row",
      value: "v",
    };
    const view = await render(row(descriptor, false));
    const mounted = renders();

    // A settings write rebuilds the descriptor into a new object; equal
    // fields must not re-render the row.
    await view.rerender(row({ ...descriptor }, false));
    expect(renders()).toBe(mounted);

    // The row-level disabled is not in the descriptor; a flip re-renders.
    await view.rerender(row({ ...descriptor }, true));
    expect(renders()).toBe(mounted + 1);

    await view.rerender(row({ ...descriptor }, true));
    expect(renders()).toBe(mounted + 1);
  });
});
