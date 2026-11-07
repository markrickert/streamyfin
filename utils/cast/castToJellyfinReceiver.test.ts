import {
  castStatus,
  fakeCast,
  MediaPlayerState,
} from "@/test-utils/googleCastModule";
import { makeApi } from "@/test-utils/jellyfinApi";
import {
  castToJellyfinReceiver,
  type ReceiverLoadOutcome,
} from "./jellyfinReceiver";

const TIMEOUT_MS = 30_000;
const movie = { Id: "item-1", Name: "Festen", Type: "Movie" as const };
const otherMovie = { Id: "item-2", Name: "Idioterne", Type: "Movie" as const };

const cast = (
  item: typeof movie | typeof otherMovie | Record<string, unknown> = movie,
) =>
  castToJellyfinReceiver(
    fakeCast.client() as never,
    { api: makeApi(), userId: "user-1" },
    { items: [item as typeof movie] },
    TIMEOUT_MS,
  );

/** What the cast resolved to so far, "pending" while it has not. */
const progressOf = async (outcome: Promise<ReceiverLoadOutcome>) => {
  let result: ReceiverLoadOutcome | "pending" = "pending";
  void outcome.then((value) => {
    result = value;
  });
  await jest.advanceTimersByTimeAsync(0);
  return result;
};

beforeEach(() => {
  // A new session id per test: the module under test keeps its channel per id.
  fakeCast.connect();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("castToJellyfinReceiver against the scripted receiver", () => {
  test("loads once the receiver plays the requested item", async () => {
    fakeCast.receiver.loads();

    expect(await cast()).toEqual({ status: "loaded" });
    expect(fakeCast.sent("PlayNow")).toHaveLength(1);
  });

  test("does not count the item already on the TV as the new load", async () => {
    // A recast of what is playing keeps the old play session until the
    // receiver opens a new one.
    fakeCast.emitMediaStatus(
      castStatus({ itemId: "item-1", playSessionId: "play-session-old" }),
    );
    const outcome = cast();
    await progressOf(outcome);

    fakeCast.emitMediaStatus(
      castStatus({ itemId: "item-1", playSessionId: "play-session-old" }),
    );
    expect(await progressOf(outcome)).toBe("pending");

    fakeCast.emitMediaStatus(
      castStatus({ itemId: "item-1", playSessionId: "play-session-new" }),
    );
    expect(await outcome).toEqual({ status: "loaded" });
  });

  test("keeps waiting while the receiver reports the item idle", async () => {
    fakeCast.receiver.loads(MediaPlayerState.IDLE);

    const outcome = cast();

    expect(await progressOf(outcome)).toBe("pending");
    await jest.advanceTimersByTimeAsync(TIMEOUT_MS);
    expect(await outcome).toEqual({ status: "timed_out" });
  });

  test.each([
    ["connectionerror", "server_unreachable"],
    ["playbackerror", "playback_failed"],
    ["error", "rejected"],
  ] as const)(
    "fails as %s when the receiver sends %s back",
    async (type, error) => {
      fakeCast.receiver.fails(type, "NoCompatibleStream");

      expect(await cast()).toEqual({
        status: "failed",
        error,
        message: { type, message: "NoCompatibleStream" },
      });
    },
  );

  test("times out when the receiver stays silent", async () => {
    fakeCast.receiver.silent();
    const outcome = cast();

    await jest.advanceTimersByTimeAsync(TIMEOUT_MS - 1);
    expect(await progressOf(outcome)).toBe("pending");

    await jest.advanceTimersByTimeAsync(1);
    expect(await outcome).toEqual({ status: "timed_out" });
  });

  test("replaces an older cast with a newer one", async () => {
    fakeCast.receiver.silent();
    const first = cast(movie);
    await progressOf(first);

    fakeCast.receiver.loads();
    const second = cast(otherMovie);

    expect(await first).toEqual({ status: "superseded" });
    expect(await second).toEqual({ status: "loaded" });
  });

  test("rejects when the message cannot be sent", async () => {
    fakeCast.refuseChannels();

    await expect(cast()).rejects.toThrow("not connected");
    expect(fakeCast.sent()).toEqual([]);
  });

  test("hands a receiver error only to the latest cast", async () => {
    const first = cast(movie);
    await progressOf(first);
    const second = cast(otherMovie);
    await progressOf(second);

    fakeCast.receiverSends({ type: "connectionerror", message: "" });

    expect(await first).toEqual({ status: "superseded" });
    expect(await second).toMatchObject({
      status: "failed",
      error: "server_unreachable",
    });
  });
});

describe("a live program cast", () => {
  const send = async (items: Record<string, unknown>[]) => {
    fakeCast.receiver.loads();
    await castToJellyfinReceiver(
      fakeCast.client() as never,
      { api: makeApi(), userId: "user-1" },
      { items: items as never, startPositionTicks: 600_000_000 },
      TIMEOUT_MS,
    );
    return fakeCast.sent("PlayNow")[0].message.options;
  };

  test("plays its channel from the live edge, as a TvChannel", async () => {
    const options = await send([
      {
        Id: "program-1",
        Name: "Evening News",
        Type: "Program",
        ChannelId: "channel-1",
        ChannelName: "News 24",
      },
    ]);

    expect(options).toEqual({
      items: [
        {
          Id: "channel-1",
          Name: "News 24",
          Type: "TvChannel",
          MediaType: "Video",
          IsFolder: false,
        },
      ],
    });
  });

  test("names the channel after the program when it has no name", async () => {
    const options = await send([
      {
        Id: "program-1",
        Name: "Evening News",
        Type: "Program",
        ChannelId: "channel-1",
      },
    ]);

    expect(options.items[0].Name).toBe("Evening News");
  });

  test("goes through as it is when the program has no channel", async () => {
    const options = await send([
      { Id: "program-1", Name: "Evening News", Type: "Program" },
    ]);

    expect(options.items[0]).toMatchObject({
      Id: "program-1",
      Type: "Program",
    });
    expect(options.startPositionTicks).toBe(600_000_000);
  });

  test("goes through as it is among other items", async () => {
    const options = await send([
      { Id: "program-1", Type: "Program", ChannelId: "channel-1" },
      { Id: "program-2", Type: "Program", ChannelId: "channel-2" },
    ]);

    expect(options.items.map((item: { Id: string }) => item.Id)).toEqual([
      "program-1",
      "program-2",
    ]);
  });
});
