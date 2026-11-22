import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { QueryWrapper } from "@/test-utils/queryWrapper";
import { InactivityTimeout } from "@/utils/atoms/settings";
import type { SavedServer } from "@/utils/secureCredentials";

/**
 * Covers `app/(auth)/(tabs)/(more)/settings.tv.tsx`, the TV settings tab root.
 * Expo Router would turn a spec under `app/` into a route.
 */

/**
 * The props each option/stepper row was last rendered with, keyed by label —
 * so a spec can hold a row's callback across a re-render.
 */
let mockOptionRowProps: Record<string, Record<string, any>> = {};
let mockStepperProps: Record<string, Record<string, any>> = {};
jest.mock("@/components/tv", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const OptionButton = jest.requireActual(
    "@/components/tv/settings/TVSettingsOptionButton",
  ).TVSettingsOptionButton;
  const Stepper = jest.requireActual(
    "@/components/tv/settings/TVSettingsStepper",
  ).TVSettingsStepper;
  return {
    TVBelowTabBar: ({ children }: { children: React.ReactNode }) => children,
    TVCustomHeadersSection: () => null,
    TVLogoutButton: () => null,
    TVSectionHeader: () => null,
    // The rows render for real: a mock that returns null hides the native
    // prop `hasTVPreferredFocus` lands on, which is the whole point of the
    // spec below. Why that prop matters on a tab root:
    // docs/conventions/tv.md. The wrappers only capture props; the inner
    // component is still the memoized one, so its render count stands.
    TVSettingsOptionButton: React.forwardRef((props: any, ref: any) => {
      mockOptionRowProps[props.label] = props;
      return React.createElement(OptionButton, { ...props, ref });
    }),
    TVSettingsRow: jest.requireActual("@/components/tv/settings/TVSettingsRow")
      .TVSettingsRow,
    TVSettingsStepper: (props: any) => {
      mockStepperProps[props.label] = props;
      return React.createElement(Stepper, props);
    },
    TVSettingsTextInput: jest.requireActual(
      "@/components/tv/settings/TVSettingsTextInput",
    ).TVSettingsTextInput,
    TVSettingsToggle: jest.requireActual(
      "@/components/tv/settings/TVSettingsToggle",
    ).TVSettingsToggle,
    useTVBelowTabBarContentTop: () => 0,
  };
});
jest.mock("@/components/login/TVPasswordEntryModal", () => ({
  TVPasswordEntryModal: () => null,
}));
/** Saved servers the screen reads; the current one lists other accounts. */
let mockServers: SavedServer[] = [];
let mockSyncPlayAvailable = true;
/** What the PIN prompt was last rendered with. */
let mockPinPrompt: { visible: boolean; onClose: () => void } | null = null;
const mockShowUserSwitchModal = jest.fn();
const mockRequestTVFocus = jest.fn();
/** Every settings row calls this hook once for each render. */
let mockRowRenders = 0;

jest.mock("@/components/tv/hooks/useTVFocusAnimation", () => {
  const actual = jest.requireActual(
    "@/components/tv/hooks/useTVFocusAnimation",
  );
  return {
    useTVFocusAnimation: (...args: unknown[]) => {
      mockRowRenders++;
      return actual.useTVFocusAnimation(...args);
    },
  };
});
jest.mock("@/components/login/TVPINEntryModal", () => ({
  TVPINEntryModal: (props: { visible: boolean; onClose: () => void }) => {
    mockPinPrompt = props;
    return null;
  },
}));
jest.mock("@/utils/requestTVFocus", () => ({
  requestTVFocus: (view: unknown) => mockRequestTVFocus(view),
}));
jest.mock(
  "react-native-mmkv",
  () => jest.requireActual("@/test-utils/mmkv").mmkvModule,
);
// The settings only read its table of bitrates. The component pulls in the
// bottom sheet, which needs the native worklets.
jest.mock("@/components/BitrateSelector", () => ({
  BITRATES: [{ key: "Max", value: undefined }],
}));
/** The settings the page renders; specs mutate it to re-render new values. */
let mockSettings: Record<string, unknown> = {};
/** Records writes and applies them to mockSettings, like the real hook. */
const mockUpdateSettings = jest.fn((patch: Record<string, unknown>) => {
  Object.assign(mockSettings, patch);
});
jest.mock("@/utils/atoms/settings", () => ({
  ...jest.requireActual("@/utils/atoms/settings"),
  ...jest.requireActual("@/test-utils/settings").makeSettingsModule(),
  useSettings: () => ({
    settings: mockSettings,
    updateSettings: mockUpdateSettings,
    pluginSettings: undefined,
  }),
}));
jest.mock(
  "@/utils/atoms/api",
  () => jest.requireActual("@/test-utils/jellyfinProvider").apiAtomsModule,
);
jest.mock("@/providers/JellyfinProvider", () => {
  const { atom } = jest.requireActual("jotai");
  return {
    ...jest.requireActual("@/test-utils/jellyfinProvider")
      .jellyfinProviderModule,
    cacheVersionAtom: atom(0),
    useJellyfin: () => ({}),
  };
});
jest.mock("@/providers/SyncPlayProvider", () => ({
  useSyncPlay: () => ({ available: mockSyncPlayAvailable }),
}));
jest.mock("@/providers/AudioStorage", () => ({ clearCache: jest.fn() }));
jest.mock("@/hooks/useMediaPreferences", () => ({
  useMediaPreferences: () => ({ cultures: [] }),
}));
const mockShowOptions = jest.fn();
jest.mock("@/hooks/useTVOptionModal", () => ({
  useTVOptionModal: () => ({ showOptions: mockShowOptions }),
}));
jest.mock("@/hooks/useTVUserSwitchModal", () => ({
  useTVUserSwitchModal: () => ({
    showUserSwitchModal: mockShowUserSwitchModal,
  }),
}));
jest.mock("@/i18n", () => ({ APP_LANGUAGES: [] }));
jest.mock("@/utils/secureCredentials", () => ({
  getPreviousServers: () => mockServers,
}));
jest.mock("@/utils/topshelf/cache", () => ({
  clearTopShelfCacheSafely: jest.fn(),
}));
// The Auto quality rows format their labels with the language.
jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

const SettingsTV = jest.requireActual(
  "@/app/(auth)/(tabs)/(more)/settings.tv",
).default;

/** The test api's server, with the signed-in user and a second, PIN protected account. */
const serverWithTwoAccounts = (): SavedServer => ({
  address: "https://jellyfin.example.com",
  accounts: [
    { userId: "user-1", username: "me", securityType: "none", savedAt: 1 },
    { userId: "user-2", username: "kid", securityType: "pin", savedAt: 2 },
  ],
});

const preferredFocusNodes = (container: {
  queryAll: (
    predicate: (node: {
      type: unknown;
      props: Record<string, unknown>;
    }) => boolean,
  ) => unknown[];
}) =>
  container.queryAll(
    (node) =>
      typeof node.type === "string" && node.props.hasTVPreferredFocus === true,
  );

/** Every string a rendered element holds, its children's included. */
const textsOf = (node: unknown): string[] => {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(textsOf);
  const children = (node as { props?: { children?: unknown } } | null)?.props
    ?.children;
  return children === undefined ? [] : textsOf(children);
};

beforeEach(() => {
  mockServers = [];
  mockSyncPlayAvailable = true;
  mockPinPrompt = null;
  mockShowUserSwitchModal.mockReset();
  mockRequestTVFocus.mockReset();
  mockRowRenders = 0;
  mockSettings = {
    ...jest.requireActual("@/utils/atoms/settings").defaultValues,
  };
  mockUpdateSettings.mockClear();
  mockShowOptions.mockReset();
  mockOptionRowProps = {};
  mockStepperProps = {};
});

describe("TV settings tab", () => {
  // Swiping across the tvOS tab bar landed on the first settings row. The row
  // rendered with `isFirst` set hasTVPreferredFocus, and a tab root that sets
  // it pulls the focus off the bar as the tab first mounts. The rule is in
  // docs/conventions/tv.md.
  test("leaves the initial focus on the tab bar", async () => {
    const { container, getByText } = await render(<SettingsTV />, {
      wrapper: QueryWrapper,
    });

    getByText("syncplay.ignore_wait");
    getByText("home.settings.security.inactivity_timeout.title");

    expect(preferredFocusNodes(container)).toHaveLength(0);
  });

  // Each of the first rows set it in its own configuration: Switch user with a
  // second account, inactivity without SyncPlay. One configuration only
  // guarded the SyncPlay row.
  test("leaves it there with another account and without SyncPlay", async () => {
    mockServers = [serverWithTwoAccounts()];
    mockSyncPlayAvailable = false;
    const { container, getByText } = await render(<SettingsTV />, {
      wrapper: QueryWrapper,
    });

    getByText("home.settings.switch_user.switch_user");
    getByText("home.settings.security.inactivity_timeout.title");

    expect(preferredFocusNodes(container)).toHaveLength(0);
  });

  // The PIN prompt is an overlay in this page. The row's hasTVPreferredFocus
  // turned true again as it closed, which handed the focus back; without it
  // the focus stayed nowhere once the prompt went away.
  test("gives the focus back to Switch user when the PIN prompt closes", async () => {
    mockServers = [serverWithTwoAccounts()];
    const { getByText } = await render(<SettingsTV />, {
      wrapper: QueryWrapper,
    });

    await fireEvent.press(getByText("home.settings.switch_user.switch_user"));
    const { onAccountSelect } = mockShowUserSwitchModal.mock.calls[0][2];
    await act(async () => {
      await onAccountSelect(mockServers[0].accounts[1]);
    });
    expect(mockPinPrompt?.visible).toBe(true);
    expect(mockRequestTVFocus).not.toHaveBeenCalled();

    await act(async () => {
      mockPinPrompt?.onClose();
    });

    await waitFor(() => expect(mockPinPrompt?.visible).toBe(false));
    expect(mockRequestTVFocus).toHaveBeenCalledTimes(1);
    // The row that opened the prompt, not just any view.
    expect(
      textsOf(mockRequestTVFocus.mock.calls[0][0]?.props?.children),
    ).toContain("home.settings.switch_user.switch_user");
  });

  // Each row was handed a new handler on every render of the page, so a state
  // change in the page re-rendered all 75 rows, about 600 ms on an Apple TV HD.
  test("a state change in the page does not re-render its rows", async () => {
    mockServers = [serverWithTwoAccounts()];
    const { getByText } = await render(<SettingsTV />, {
      wrapper: QueryWrapper,
    });
    await fireEvent.press(getByText("home.settings.switch_user.switch_user"));
    const { onAccountSelect } = mockShowUserSwitchModal.mock.calls[0][2];
    const rows = mockRowRenders;
    expect(rows).toBeGreaterThan(20);

    await act(async () => {
      await onAccountSelect(mockServers[0].accounts[1]);
    });

    expect(mockPinPrompt?.visible).toBe(true);
    // The page re-rendered; the rows whose values did not change did not.
    expect(mockRowRenders - rows).toBeLessThan(5);
  });

  // A row's callback keeps its identity across a settings change — a new
  // function per render is what used to re-render every row — and still
  // runs the latest closure: the option modal gets the new selection, and
  // the stepper computes from the new value.
  test("keeps row callbacks stable and acting on the latest settings", async () => {
    const { getByText, queryByText, rerender } = await render(<SettingsTV />, {
      wrapper: QueryWrapper,
    });

    // Steppers show a formatted value on the first paint — an earlier
    // dispatcher looked the formatter up in the committed rows and came
    // back blank until the mount effect landed.
    getByText("1.0x");
    getByText("10s");
    expect(queryByText("60%")).toBeNull();

    const inactivityLabel = "home.settings.security.inactivity_timeout.title";
    const propsBefore = mockOptionRowProps[inactivityLabel];
    const pressBefore = propsBefore.onPress as () => void;
    expect(typeof pressBefore).toBe("function");

    // A committed settings change: the page re-renders with the new value.
    mockSettings = {
      ...mockSettings,
      inactivityTimeout: InactivityTimeout.FiveMinutes,
    };
    await rerender(<SettingsTV />);

    // The same callback survives the re-render...
    expect(mockOptionRowProps[inactivityLabel].onPress).toBe(pressBefore);

    // ...and still opens the modal with the latest options: the timeout set
    // after it was captured is the selected one, not the Disabled the page
    // mounted with.
    await act(async () => {
      pressBefore();
    });
    const optionModal = mockShowOptions.mock.calls.at(-1)?.[0] as {
      options: { value: InactivityTimeout; selected: boolean }[];
      onSelect: (value: InactivityTimeout) => void;
    };
    expect(optionModal.options.find((option) => option.selected)?.value).toBe(
      InactivityTimeout.FiveMinutes,
    );

    // And the modal's select writes through the latest updateSettings.
    await act(async () => {
      optionModal.onSelect(InactivityTimeout.ThirtyMinutes);
    });
    expect(mockUpdateSettings).toHaveBeenLastCalledWith({
      inactivityTimeout: InactivityTimeout.ThirtyMinutes,
    });

    // A stepper computes from the latest committed settings, too: with
    // subtitleSize at 2.95 its plus press lands on the 3.0 cap rather than
    // on the 1.0 the row mounted with.
    const stepperLabel = "home.settings.subtitles.subtitle_size";
    const increaseBefore = mockStepperProps[stepperLabel]
      .onIncrease as () => void;
    expect(typeof increaseBefore).toBe("function");
    mockSettings = { ...mockSettings, subtitleSize: 2.95 };
    await rerender(<SettingsTV />);
    expect(mockStepperProps[stepperLabel].onIncrease).toBe(increaseBefore);
    await act(async () => {
      increaseBefore();
    });
    expect(mockUpdateSettings).toHaveBeenLastCalledWith({ subtitleSize: 3 });

    // A formatted value is there the moment a conditional stepper first
    // appears, not after a commit effect catches up.
    mockSettings = { ...mockSettings, subtitleBackground: true };
    await rerender(<SettingsTV />);
    getByText("60%");
  });
});
