import { act, render, waitFor } from "@testing-library/react-native";
import { createStore, Provider } from "jotai";
import {
  RECEIVER_LIVENESS_WINDOW_MS,
  RECEIVER_STOP_GRACE_MS,
} from "@/constants/Cast";
import { apiAtom } from "@/providers/JellyfinProvider";
import { setJellyfinHeaders } from "@/test-utils/customHeaders";
import { castStatus, fakeCast } from "@/test-utils/googleCastModule";
import { makeApi } from "@/test-utils/jellyfinApi";
import { JellyfinCastStopReporter } from "./JellyfinCastStopReporter";

jest.mock(
  "@/providers/JellyfinProvider",
  () =>
    jest.requireActual("@/test-utils/jellyfinProvider").jellyfinProviderModule,
);
jest.mock("@/utils/customHeaders", () =>
  jest.requireActual("@/test-utils/customHeaders").customHeadersModule(),
);
jest.mock("@/utils/log", () => ({
  logAndCaptureError: () => undefined,
  writeInfoLog: () => undefined,
}));

const receiverSession = {
  Id: "session-tv",
  Client: "Chromecast",
  UserId: "user-1",
  DeviceName: "Living Room TV",
  DeviceId: "TGl2aW5nIFJvb20gVFY=",
  ApplicationVersion: "1.3.0",
  NowPlayingItem: { Id: "item-1" },
  PlayState: { PositionTicks: 540_380_000, MediaSourceId: "source-1" },
  LastPlaybackCheckIn: "2026-09-16T19:00:12.000Z",
};

let fetchMock: jest.SpiedFunction<typeof fetch>;
let api: ReturnType<typeof makeApi>;

const mountReporter = async () => {
  const store = createStore();
  store.set(apiAtom, api);
  await render(
    <Provider store={store}>
      <JellyfinCastStopReporter />
    </Provider>,
  );
};

/** Casts the item on the TV, the way the receiver reports it to the phone. */
const startPlaying = async () => {
  await act(async () => {
    fakeCast.connect();
    fakeCast.emitMediaStatus(
      castStatus({ itemId: "item-1", playSessionId: "play-session-1" }),
    );
  });
};

const stoppedRequests = () =>
  fetchMock.mock.calls.filter(([url]) =>
    String(url).endsWith("/Sessions/Playing/Stopped"),
  );

beforeEach(() => {
  setJellyfinHeaders();
  api = makeApi();
  api.mock.onGet(/\/Sessions/).reply(200, [receiverSession]);
  fetchMock = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(null, { status: 204 }));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("JellyfinCastStopReporter", () => {
  test("reports the stop to Jellyfin when casting is stopped from the phone", async () => {
    await mountReporter();
    await startPlaying();

    await act(async () => fakeCast.disconnect());

    await waitFor(() => expect(stoppedRequests()).toHaveLength(1));
    const [url, init] = stoppedRequests()[0] as [string, RequestInit];
    expect(url).toBe("https://jellyfin.example.com/Sessions/Playing/Stopped");
    expect(JSON.parse(init.body as string)).toEqual({
      ItemId: "item-1",
      MediaSourceId: "source-1",
      PositionTicks: 540_380_000,
      PlaySessionId: "play-session-1",
    });
  });

  test("reports nothing when the session ends before anything played", async () => {
    await mountReporter();
    await act(async () => {
      fakeCast.connect();
    });

    await act(async () => fakeCast.disconnect());

    expect(api.mock.history.get).toHaveLength(0);
    expect(stoppedRequests()).toEqual([]);
  });

  test("reports nothing when the receiver already stopped the item itself", async () => {
    api.mock.reset();
    api.mock
      .onGet(/\/Sessions/)
      .reply(200, [{ ...receiverSession, NowPlayingItem: undefined }]);
    await mountReporter();
    await startPlaying();

    await act(async () => fakeCast.disconnect());

    await waitFor(() => expect(api.mock.history.get).toHaveLength(1));
    expect(stoppedRequests()).toEqual([]);
  });

  test("reports once, not again for the next session that ends", async () => {
    await mountReporter();
    await startPlaying();
    await act(async () => fakeCast.disconnect());
    await waitFor(() => expect(stoppedRequests()).toHaveLength(1));

    await act(async () => {
      fakeCast.connect();
    });
    await act(async () => fakeCast.disconnect());

    expect(stoppedRequests()).toHaveLength(1);
  });

  test("reports a connection loss only once the receiver has stopped checking in", async () => {
    // The TV may still be playing after a lost connection, so the report
    // waits and compares two reads of the receiver's session.
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    try {
      await mountReporter();
      await startPlaying();

      await act(async () => fakeCast.disconnect("connection lost"));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(RECEIVER_STOP_GRACE_MS);
      });
      expect(stoppedRequests()).toEqual([]);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(RECEIVER_LIVENESS_WINDOW_MS);
      });
      expect(stoppedRequests()).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
