import { createElement, useSyncExternalStore } from "react";
// The enums are plain values, so the fake takes the real ones: a renamed
// member then breaks the spec instead of hiding behind a copy.
import CastState from "react-native-google-cast/src/types/CastState";
import MediaPlayerIdleReason from "react-native-google-cast/src/types/MediaPlayerIdleReason";
import MediaPlayerState from "react-native-google-cast/src/types/MediaPlayerState";
import PlayServicesState from "react-native-google-cast/src/types/PlayServicesState";

/**
 * A `react-native-google-cast` double for specs, wired once through
 * `moduleNameMapper` so every spec gets it and `unitSetup` resets it. One
 * in-memory session store drives the hooks, `CastContext` and the session
 * manager, so a component re-renders when `fakeCast` connects or disconnects.
 * Changes to that store land outside React: wrap them in `act()` when a
 * component is mounted.
 *
 * Specs drive and read it through `fakeCast`:
 *
 *   act(() => fakeCast.connect());
 *   fakeCast.receiver.loads();
 *   ... exercise the app ...
 *   expect(fakeCast.sent("PlayNow")).toHaveLength(1);
 *
 * `reset()` leaves session-manager listeners registered, because
 * `utils/cast/jellyfinReceiver` subscribes to them once per module load. Call
 * `connect()` in `beforeEach` in specs that exercise it: that module caches its
 * channel per session id, and a new id is what drops the previous test's.
 */

export {
  CastState,
  MediaPlayerIdleReason,
  MediaPlayerState,
  PlayServicesState,
};

export const JELLYFIN_NAMESPACE = "urn:x-cast:com.connectsdk";

type Message = Record<string, any> | string;
type ReceiverErrorType = "connectionerror" | "playbackerror" | "error";

export interface FakeDevice {
  deviceId: string;
  friendlyName: string;
  modelName: string;
  ipAddress: string;
  deviceVersion: string;
  capabilities: string[];
  icons: unknown[];
}

export interface FakeMediaStatus {
  playerState?: MediaPlayerState;
  idleReason?: MediaPlayerIdleReason;
  currentItemId?: number;
  streamPosition?: number;
  mediaInfo?: {
    contentId?: string;
    metadata?: { title?: string };
    customData?: { itemId?: string; playSessionId?: string };
  };
}

interface FakeChannel {
  namespace: string;
  connected: boolean;
  writable: boolean;
  onMessage: (listener: (message: Message) => void) => void;
  offMessage: () => void;
  sendMessage: (message: Message) => Promise<void>;
  remove: () => Promise<void>;
}

interface FakeSession {
  id: string;
  client: FakeClient;
  getClient: () => FakeClient;
  getCastDevice: () => Promise<FakeDevice | null>;
  addChannel: (namespace: string) => Promise<FakeChannel>;
}

interface FakeClient {
  getMediaStatus: () => Promise<FakeMediaStatus | null>;
  onMediaStatusUpdated: (handler: StatusListener) => { remove: () => void };
  stop: () => Promise<void>;
}

type StatusListener = (status: FakeMediaStatus | null) => void;
type SessionListener = (session: FakeSession, error?: string) => void;
type SessionEvent = "starting" | "started" | "suspended" | "resumed" | "ended";

const defaultDevice = (): FakeDevice => ({
  deviceId: "4f0c2b9d8e7a6b5c4d3e2f1a0b9c8d7e",
  friendlyName: "Living Room TV",
  modelName: "Chromecast",
  ipAddress: "192.168.1.20",
  deviceVersion: "1.0",
  capabilities: ["VideoOut", "AudioOut"],
  icons: [],
});

interface Store {
  session: FakeSession | null;
  suspended: FakeSession | null;
  mediaStatus: FakeMediaStatus | null;
  playServices: PlayServicesState;
}

const initialStore = (): Store => ({
  session: null,
  suspended: null,
  mediaStatus: null,
  playServices: PlayServicesState.SUCCESS,
});

let store = initialStore();
const storeListeners = new Set<() => void>();
const statusListeners = new Set<StatusListener>();
const sessionListeners: Record<SessionEvent, Set<SessionListener>> = {
  starting: new Set(),
  started: new Set(),
  suspended: new Set(),
  resumed: new Set(),
  ended: new Set(),
};
const castStateListeners = new Set<(state: CastState) => void>();

let sessionCount = 0;
let playSessionCount = 0;
let channels: (FakeChannel & { live: boolean; hear: (m: Message) => void })[] =
  [];
let sentMessages: {
  namespace: string;
  /** Which opened channel carried it, counting from 0; null for the media client. */
  channel: number | null;
  message: Record<string, any>;
}[] = [];
let shownDialogs: string[] = [];
let channelsConnect = true;
let channelsHeld: Promise<void> | null = null;
let renewSessionOnChannelAdd = false;
let receiverMode: ReceiverMode = { kind: "silent" };

type ReceiverMode =
  | { kind: "silent" }
  | { kind: "loads"; playerState: MediaPlayerState }
  | { kind: "fails"; type: ReceiverErrorType; message: string };

const subscribe = (listener: () => void) => {
  storeListeners.add(listener);
  return () => void storeListeners.delete(listener);
};

const castStateOf = (state: Store) =>
  state.session ? CastState.CONNECTED : CastState.NOT_CONNECTED;

const update = (patch: Partial<Store>) => {
  const before = castStateOf(store);
  store = { ...store, ...patch };
  for (const listener of [...storeListeners]) listener();
  const after = castStateOf(store);
  if (before !== after) {
    for (const listener of [...castStateListeners]) listener(after);
  }
};

const emitSession = (
  event: SessionEvent,
  session: FakeSession,
  error?: string,
) => {
  for (const listener of [...sessionListeners[event]]) listener(session, error);
};

const subscription = <T>(set: Set<T>, listener: T) => {
  set.add(listener);
  return { remove: () => void set.delete(listener) };
};

const setMediaStatus = (status: FakeMediaStatus | null) => {
  update({ mediaStatus: status });
  for (const listener of [...statusListeners]) listener(status);
};

const deliver = (message: Message, namespace: string) => {
  // Both native modules hand the payload to JS as the raw JSON string.
  const raw = typeof message === "string" ? message : JSON.stringify(message);
  for (const channel of channels) {
    if (channel.live && channel.namespace === namespace) channel.hear(raw);
  }
};

const respond = (message: Record<string, any>) => {
  if (message.command !== "PlayNow" || receiverMode.kind === "silent") return;
  const mode = receiverMode;
  // After the send resolved, as a real receiver would: the sender has its
  // listeners in place by then.
  void Promise.resolve().then(() => {
    if (mode.kind === "fails") {
      deliver({ type: mode.type, message: mode.message }, JELLYFIN_NAMESPACE);
      return;
    }
    const items: { Id?: string; Name?: string }[] =
      message.options?.items ?? [];
    const item = items[message.options?.startIndex ?? 0];
    playSessionCount += 1;
    setMediaStatus({
      playerState: mode.playerState,
      currentItemId: 1,
      streamPosition: 0,
      mediaInfo: {
        metadata: { title: item?.Name },
        customData: {
          itemId: item?.Id,
          playSessionId: `play-session-${playSessionCount}`,
        },
      },
    });
  });
};

const makeChannel = (namespace: string): FakeChannel => {
  let listener: ((message: Message) => void) | undefined;
  const entry: FakeChannel & { live: boolean; hear: (m: Message) => void } = {
    namespace,
    connected: channelsConnect,
    writable: true,
    live: true,
    hear: (message) => listener?.(message),
    onMessage: (next) => {
      listener = next;
    },
    offMessage: () => {
      listener = undefined;
    },
    sendMessage: async (message) => {
      const parsed =
        typeof message === "string" ? safeParse(message) : (message as object);
      sentMessages.push({
        namespace,
        channel: channels.indexOf(entry),
        message: parsed as Record<string, any>,
      });
      respond(parsed as Record<string, any>);
    },
    remove: async () => {
      entry.live = false;
      listener = undefined;
    },
  };
  channels.push(entry);
  return entry;
};

const safeParse = (message: string): Record<string, any> => {
  try {
    return JSON.parse(message);
  } catch {
    return { raw: message };
  }
};

const addChannel = async (
  namespace: string,
  onMessage?: (message: Message) => void,
): Promise<FakeChannel> => {
  if (channelsHeld) await channelsHeld;
  if (renewSessionOnChannelAdd && store.session) {
    // A session that changes while the channel opens.
    update({ session: makeSession(`${store.session.id}-renewed`) });
  }
  const channel = makeChannel(namespace);
  if (onMessage) channel.onMessage(onMessage);
  return channel;
};

const makeClient = (): FakeClient => ({
  getMediaStatus: async () => store.mediaStatus,
  onMediaStatusUpdated: (handler) => subscription(statusListeners, handler),
  stop: async () => {
    sentMessages.push({
      namespace: "urn:x-cast:com.google.cast.media",
      channel: null,
      message: { type: "STOP" },
    });
    setMediaStatus({
      ...store.mediaStatus,
      playerState: MediaPlayerState.IDLE,
      idleReason: MediaPlayerIdleReason.CANCELLED,
    });
  },
});

let currentDevice: FakeDevice | null = defaultDevice();

const makeSession = (id: string): FakeSession => {
  const client = makeClient();
  const session: FakeSession = {
    id,
    client,
    getClient: () => client,
    getCastDevice: async () => currentDevice,
    addChannel: (namespace) => addChannel(namespace),
  };
  return session;
};

const sessionManager = {
  getCurrentCastSession: async () => store.session,
  endCurrentSession: async () => {
    if (store.session) fakeCast.disconnect();
  },
  onSessionStarting: (l: SessionListener) =>
    subscription(sessionListeners.starting, l),
  onSessionStarted: (l: SessionListener) =>
    subscription(sessionListeners.started, l),
  onSessionSuspended: (l: SessionListener) =>
    subscription(sessionListeners.suspended, l),
  onSessionResumed: (l: SessionListener) =>
    subscription(sessionListeners.resumed, l),
  onSessionEnded: (l: SessionListener) =>
    subscription(sessionListeners.ended, l),
};

const discoveryManager = {
  startDiscovery: async () => {},
  stopDiscovery: async () => {},
  getDevices: async () => (currentDevice ? [currentDevice] : []),
  onDevicesUpdated: () => ({ remove: () => {} }),
};

const CastContext = {
  getPlayServicesState: async () => store.playServices,
  getCastState: async () => castStateOf(store),
  onCastStateChanged: (listener: (state: CastState) => void) =>
    subscription(castStateListeners, listener),
  getSessionManager: () => sessionManager,
  getDiscoveryManager: () => discoveryManager,
  showCastDialog: async () => {
    shownDialogs.push("castDialog");
    return true;
  },
  showExpandedControls: async () => {
    shownDialogs.push("expandedControls");
    return true;
  },
  showPlayServicesErrorDialog: (state: PlayServicesState) => {
    shownDialogs.push(`playServicesError:${state}`);
  },
};

const CastChannel = { add: addChannel };

export const useCastSession = () =>
  useSyncExternalStore(
    subscribe,
    () => store.session,
    () => store.session,
  );
export const useRemoteMediaClient = () => useCastSession()?.client ?? null;
export const useMediaStatus = () => {
  const session = useCastSession();
  const status = useSyncExternalStore(
    subscribe,
    () => store.mediaStatus,
    () => store.mediaStatus,
  );
  return session ? status : null;
};
export const useCastDevice = () => (useCastSession() ? currentDevice : null);
export const useCastState = () =>
  useSyncExternalStore(
    subscribe,
    () => castStateOf(store),
    () => castStateOf(store),
  );
export const useDevices = () => (currentDevice ? [currentDevice] : []);

// Required on use: the setup file loads this module for every spec, and most
// of them never render a Cast button.
export const CastButton = (props: Record<string, unknown>) =>
  createElement(require("react-native").View, {
    testID: "cast-button",
    ...props,
  });

/** A media status the way the Jellyfin receiver fills it in. */
export const castStatus = ({
  itemId,
  playSessionId,
  playerState = MediaPlayerState.PLAYING,
  title,
}: {
  itemId: string;
  playSessionId: string;
  playerState?: MediaPlayerState;
  title?: string;
}): FakeMediaStatus => ({
  playerState,
  currentItemId: 1,
  mediaInfo: { metadata: { title }, customData: { itemId, playSessionId } },
});

export const fakeCast = {
  /** Starts a session on a TV, which the hooks and session listeners see. */
  connect: (
    options: { sessionId?: string; device?: Partial<FakeDevice> | null } = {},
  ) => {
    currentDevice =
      options.device === null
        ? null
        : { ...defaultDevice(), ...options.device };
    sessionCount += 1;
    const session = makeSession(options.sessionId ?? `session-${sessionCount}`);
    emitSession("starting", session);
    update({ session, suspended: null, mediaStatus: null });
    emitSession("started", session);
    return session.id;
  },

  /** Ends the session. `error` set means a connection loss, not a stop. */
  disconnect: (error?: string) => {
    const session = store.session ?? store.suspended;
    if (!session) return;
    update({ session: null, suspended: null, mediaStatus: null });
    emitSession("ended", session, error);
  },

  /** The app went to the background: the SDK suspends and keeps the session. */
  suspend: () => {
    const session = store.session;
    if (!session) return;
    update({ session: null, suspended: session });
    emitSession("suspended", session);
  },

  /** Rejoins a suspended session, or re-announces the live one. */
  resume: () => {
    const session = store.suspended ?? store.session;
    if (!session) return;
    update({ session, suspended: null });
    emitSession("resumed", session);
  },

  setPlayServices: (state: PlayServicesState) =>
    update({ playServices: state }),

  /** The receiver reports a media status; listeners and `useMediaStatus` see it. */
  emitMediaStatus: (status: FakeMediaStatus | null) => setMediaStatus(status),

  /** The receiver sends a message on a custom channel, as the raw JSON string. */
  receiverSends: (message: Message, namespace = JELLYFIN_NAMESPACE) =>
    deliver(message, namespace),

  /** The current session's media client, as `useRemoteMediaClient()` returns it. */
  client: () => {
    if (!store.session) throw new Error("fakeCast: no session is connected");
    return store.session.client;
  },

  /** Messages that left the phone, in order, parsed back from their JSON. */
  sent: (command?: string) =>
    sentMessages.filter(
      (entry) => !command || entry.message.command === command,
    ),

  /** Native dialogs the app asked for: "castDialog", "expandedControls", "playServicesError:<state>". */
  dialogs: () => [...shownDialogs],

  /** Channels the app opened and still holds. */
  openChannels: () => channels.filter((channel) => channel.live),
  /** Every channel the app opened since the last reset, removed ones included. */
  allChannels: () => [...channels],

  /** Channels open as not connected, which is how a session-less open ends. */
  refuseChannels: () => {
    channelsConnect = false;
  },
  /** Holds every channel open until the returned function is called. */
  holdChannelOpens: () => {
    let release = () => {};
    channelsHeld = new Promise<void>((resolve) => {
      release = () => {
        channelsHeld = null;
        resolve();
      };
    });
    return release;
  },
  /** Gives the session a new id each time a channel opens. */
  renewSessionOnChannelOpen: () => {
    renewSessionOnChannelAdd = true;
  },
  /** Changes the session id under the app, as a rejoin on another session does. */
  changeSessionId: (id: string) => {
    if (store.session) update({ session: makeSession(id) });
  },
  setDevice: (device: Partial<FakeDevice> | null) => {
    currentDevice = device === null ? null : { ...defaultDevice(), ...device };
  },

  /** The scripted Jellyfin receiver; it answers `PlayNow` and is silent otherwise. */
  receiver: {
    /** Reports the requested item under a new play session, in `playerState`. */
    loads: (playerState: MediaPlayerState = MediaPlayerState.PLAYING) => {
      receiverMode = { kind: "loads", playerState };
    },
    /** Answers `PlayNow` with one of the load errors the receiver sends. */
    fails: (type: ReceiverErrorType, message = "") => {
      receiverMode = { kind: "fails", type, message };
    },
    silent: () => {
      receiverMode = { kind: "silent" };
    },
  },

  /** Back to no session, Play Services available and a silent receiver. */
  reset: () => {
    store = initialStore();
    statusListeners.clear();
    channels = [];
    sentMessages = [];
    shownDialogs = [];
    channelsConnect = true;
    channelsHeld = null;
    renewSessionOnChannelAdd = false;
    receiverMode = { kind: "silent" };
    currentDevice = defaultDevice();
    for (const listener of [...storeListeners]) listener();
  },
};

export default CastContext;
export { CastChannel, CastContext };
