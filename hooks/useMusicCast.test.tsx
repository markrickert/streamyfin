import { act, renderHook } from "@testing-library/react-native";
import { Alert } from "react-native";
import {
  castStatus,
  fakeCast,
  PlayServicesState,
} from "@/test-utils/googleCastModule";
import { makeApi } from "@/test-utils/jellyfinApi";
import { useMusicCast } from "./useMusicCast";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock("@/utils/log", () => ({
  logAndCaptureError: () => undefined,
  writeErrorLog: () => undefined,
}));

const track = (n: number) => ({
  Id: `track-${n}`,
  Name: `Track ${n}`,
  Type: "Audio" as const,
  MediaType: "Audio" as const,
});

const renderCast = () =>
  renderHook(() => useMusicCast({ api: makeApi(), userId: "user-1" }));

let alertSpy: jest.SpiedFunction<typeof Alert.alert>;

beforeEach(() => {
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  fakeCast.connect();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("useMusicCast", () => {
  test("follows the Cast session", async () => {
    const { result } = await renderCast();
    expect(result.current.isConnected).toBe(true);

    await act(async () => fakeCast.disconnect());

    expect(result.current.isConnected).toBe(false);
    expect(result.current.client).toBeNull();
  });

  test("casts nothing without a session", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    await act(async () => fakeCast.disconnect());
    const { result } = await renderCast();

    let cast: boolean | undefined;
    await act(async () => {
      cast = await result.current.castTrack(track(1));
    });

    expect(cast).toBe(false);
    expect(fakeCast.sent()).toEqual([]);
  });

  test("sends the queue around the chosen track and opens the controls once it plays", async () => {
    fakeCast.receiver.loads();
    const { result } = await renderCast();

    let cast: boolean | undefined;
    await act(async () => {
      cast = await result.current.castQueue({
        queue: [track(1), track(2), track(3)],
        startIndex: 1,
      });
    });

    expect(cast).toBe(true);
    const [{ message }] = fakeCast.sent("PlayNow");
    expect(message.receiverName).toBe("Living Room TV");
    expect(message.options.startIndex).toBe(1);
    expect(
      message.options.items.map((item: { Id: string }) => item.Id),
    ).toEqual(["track-1", "track-2", "track-3"]);
    expect(fakeCast.dialogs()).toEqual(["expandedControls"]);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  test("keeps the chosen track in a queue longer than one message holds", async () => {
    fakeCast.receiver.loads();
    const queue = Array.from({ length: 250 }, (_, i) => track(i));
    const { result } = await renderCast();

    await act(async () => {
      await result.current.castQueue({ queue, startIndex: 200 });
    });

    const { options } = fakeCast.sent("PlayNow")[0].message;
    expect(options.items).toHaveLength(100);
    expect(options.items[options.startIndex].Id).toBe("track-200");
  });

  test("shows the Play Services dialog and sends nothing when they are missing", async () => {
    await act(async () => fakeCast.setPlayServices(PlayServicesState.MISSING));
    const { result } = await renderCast();

    let cast: boolean | undefined;
    await act(async () => {
      cast = await result.current.castTrack(track(1));
    });

    expect(cast).toBe(false);
    expect(fakeCast.dialogs()).toEqual(["playServicesError:missing"]);
    expect(fakeCast.sent()).toEqual([]);
  });

  test("tells the user when the receiver cannot reach the server", async () => {
    fakeCast.receiver.fails("connectionerror");
    const { result } = await renderCast();

    let cast: boolean | undefined;
    await act(async () => {
      cast = await result.current.castTrack(track(1));
    });

    expect(cast).toBe(false);
    expect(alertSpy).toHaveBeenCalledWith(
      "player.client_error",
      "player.chromecast_server_unreachable",
    );
    expect(fakeCast.dialogs()).toEqual([]);
  });

  test("tells the user when the cast could not be sent", async () => {
    fakeCast.refuseChannels();
    const { result } = await renderCast();

    await act(async () => {
      await result.current.castTrack(track(1));
    });

    expect(alertSpy).toHaveBeenCalledWith(
      "player.client_error",
      "player.chromecast_playback_failed",
    );
  });

  test("stops the receiver's playback when casting stops", async () => {
    await act(async () =>
      fakeCast.emitMediaStatus(
        castStatus({ itemId: "track-1", playSessionId: "play-session-1" }),
      ),
    );
    const { result } = await renderCast();

    await act(async () => {
      await result.current.stopCasting();
    });

    expect(fakeCast.sent()).toEqual([
      expect.objectContaining({ message: { type: "STOP" } }),
    ]);
  });
});
