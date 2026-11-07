import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import { OfflineModeProvider } from "@/providers/OfflineModeProvider";
import {
  castStatus,
  fakeCast,
  PlayServicesState,
} from "@/test-utils/googleCastModule";
import { PlayButton } from "./PlayButton";

const mockPlayMedia = jest.fn();
const mockShowActionSheet = jest.fn();

jest.mock(
  "react-native-mmkv",
  () => jest.requireActual("@/test-utils/mmkv").mmkvModule,
);
jest.mock("@expo/react-native-action-sheet", () => ({
  useActionSheet: () => ({ showActionSheetWithOptions: mockShowActionSheet }),
}));
// The button's progress bar is animation only; the double lacks these three.
jest.mock("react-native-reanimated", () => ({
  ...jest.requireActual("@/test-utils/reanimated").reanimatedModule,
  useDerivedValue: (derive: () => unknown) => ({ value: derive() }),
  interpolateColor: () => "#000",
  Easing: { bezier: () => (t: number) => t },
}));
jest.mock("@gorhom/bottom-sheet", () => ({ BottomSheetView: () => null }));
jest.mock(
  "@/providers/JellyfinProvider",
  () =>
    jest.requireActual("@/test-utils/jellyfinProvider").jellyfinProviderModule,
);
jest.mock(
  "@/utils/atoms/api",
  () => jest.requireActual("@/test-utils/jellyfinProvider").apiAtomsModule,
);
jest.mock("@/utils/atoms/settings", () =>
  jest.requireActual("@/test-utils/settings").makeSettingsModule(),
);
jest.mock("@/hooks/usePlayMedia", () => ({
  usePlayMedia: () => mockPlayMedia,
}));
jest.mock("@/providers/Downloads/database", () => ({
  getDownloadedItemById: () => undefined,
}));
jest.mock("@/providers/GlobalModalProvider", () => ({
  useGlobalModal: () => ({ showModal: () => {}, hideModal: () => {} }),
}));
jest.mock("@/providers/SyncPlayProvider", () => ({
  useSyncPlay: () => ({ enabled: false }),
}));
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock("@/utils/log", () => ({
  logAndCaptureError: () => undefined,
  writeErrorLog: () => undefined,
  writeInfoLog: () => undefined,
}));

const item = { Id: "item-1", Name: "Festen", Type: "Movie" as const };
const colors = { primary: "#fff", secondary: "#000", text: "#000" };

const renderButton = () =>
  render(
    <OfflineModeProvider isOffline={false}>
      <PlayButton
        item={item}
        selectedOptions={{ bitrate: undefined } as never}
        colors={colors as never}
      />
    </OfflineModeProvider>,
  );

const pressPlay = () =>
  fireEvent.press(screen.getByLabelText("accessibility.play_button"));

/** Presses an entry of the action sheet the button opened. */
const choose = async (label: string) => {
  const [config, onSelect] = mockShowActionSheet.mock.calls[0];
  await act(async () => {
    await onSelect(config.options.indexOf(label));
  });
};

beforeEach(() => {
  mockPlayMedia.mockClear();
  mockShowActionSheet.mockClear();
  fakeCast.connect();
});

describe("PlayButton without a Cast session", () => {
  beforeEach(async () => {
    await act(async () => fakeCast.disconnect());
  });

  test("plays on the phone without asking where", async () => {
    await renderButton();

    await pressPlay();

    await waitFor(() =>
      expect(mockPlayMedia).toHaveBeenCalledWith(
        expect.objectContaining({ itemId: "item-1" }),
        { item },
      ),
    );
    expect(mockShowActionSheet).not.toHaveBeenCalled();
    expect(fakeCast.sent()).toEqual([]);
  });
});

describe("PlayButton with a Cast session", () => {
  test("offers Chromecast, the device and cancelling", async () => {
    await renderButton();

    await pressPlay();

    expect(mockShowActionSheet.mock.calls[0][0]).toMatchObject({
      options: ["Chromecast", "Device", "Cancel"],
      cancelButtonIndex: 2,
    });
    expect(mockPlayMedia).not.toHaveBeenCalled();
  });

  test("plays on the phone when Device is chosen", async () => {
    await renderButton();
    await pressPlay();

    await choose("Device");

    expect(mockPlayMedia).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: "item-1" }),
      { item },
    );
    expect(fakeCast.sent()).toEqual([]);
  });

  test("does nothing when the choice is cancelled", async () => {
    await renderButton();
    await pressPlay();

    await choose("Cancel");

    expect(mockPlayMedia).not.toHaveBeenCalled();
    expect(fakeCast.sent()).toEqual([]);
  });

  test("sends the item to the receiver and opens the expanded controls once it loads", async () => {
    fakeCast.receiver.loads();
    await renderButton();
    await pressPlay();

    await choose("Chromecast");

    expect(fakeCast.sent("PlayNow")).toHaveLength(1);
    expect(fakeCast.sent("PlayNow")[0].message).toMatchObject({
      receiverName: "Living Room TV",
      options: { items: [{ Id: "item-1", Name: "Festen" }] },
    });
    expect(fakeCast.dialogs()).toEqual(["expandedControls"]);
  });

  test("keeps the controls closed when reopening the media already playing", async () => {
    // The expanded controls are already on screen for it.
    await act(async () =>
      fakeCast.emitMediaStatus(
        castStatus({
          itemId: "item-1",
          playSessionId: "play-session-old",
          title: "Festen",
        }),
      ),
    );
    fakeCast.receiver.loads();
    await renderButton();
    await pressPlay();

    await choose("Chromecast");

    expect(fakeCast.sent("PlayNow")).toHaveLength(1);
    expect(fakeCast.dialogs()).toEqual([]);
  });

  test("keeps the controls closed when the receiver fails to load", async () => {
    fakeCast.receiver.fails("connectionerror");
    await renderButton();
    await pressPlay();

    await choose("Chromecast");

    expect(fakeCast.dialogs()).toEqual([]);
  });

  test.each([PlayServicesState.MISSING, PlayServicesState.UPDATE_REQUIRED])(
    "shows the Play Services dialog and sends nothing when they are %s",
    async (state) => {
      await act(async () => fakeCast.setPlayServices(state));
      await renderButton();
      await pressPlay();

      await choose("Chromecast");

      expect(fakeCast.dialogs()).toEqual([`playServicesError:${state}`]);
      expect(fakeCast.sent()).toEqual([]);
    },
  );
});
