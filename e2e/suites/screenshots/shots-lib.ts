import { createHash } from "node:crypto";

export type Platform = "ios" | "android" | "android-tv" | "apple-tv";

export interface PlatformSpec {
  /** Built with EXPO_TV=1: its own prebuild, its own worktree. */
  tv: boolean;
  /** An Xcode build and a simulator, as against Gradle and an emulator. */
  apple: boolean;
  /** The file or folder a build leaves in the cache. */
  artifact: string;
  /** The masks file, in this folder. */
  masks: string;
}

export const PLATFORMS: Record<Platform, PlatformSpec> = {
  ios: {
    tv: false,
    apple: true,
    artifact: "Streamyfin.app",
    masks: "masks-ios-phone.json",
  },
  android: {
    tv: false,
    apple: false,
    artifact: "app.apk",
    masks: "masks-android-phone.json",
  },
  "android-tv": {
    tv: true,
    apple: false,
    artifact: "app.apk",
    masks: "masks-android-tv.json",
  },
  "apple-tv": {
    tv: true,
    apple: true,
    artifact: "Streamyfin.app",
    masks: "masks-ios-tv.json",
  },
};

export const isPlatform = (value: string): value is Platform =>
  Object.hasOwn(PLATFORMS, value);

export const shortSha = (sha: string) => sha.slice(0, 8);

export interface CachedBuild {
  sha: string;
  fingerprint: string;
}

/**
 * An earlier build whose native code is the same, so a repack of its binary with another commit's
 * JS equals a full build of that commit. Never the commit itself.
 */
export const findRepackSource = (
  cached: CachedBuild[],
  fingerprint: string,
  excludeSha: string,
) => cached.find((c) => c.fingerprint === fingerprint && c.sha !== excludeSha);

/** The UDID of the first booted iPhone simulator in `simctl list devices booted`. */
export const parseBootedIphone = (listing: string) =>
  /^\s*iPhone[^(]*\(([0-9A-F-]{36})\) \(Booted\)/m.exec(listing)?.[1];

export interface AdbDevice {
  serial: string;
  tv: boolean;
}

/**
 * The emulator to use. A physical device on the same adb server is never picked by default: the
 * flows sign in and change state, and the owner of a plugged-in phone did not ask for that.
 */
export const pickEmulator = (devices: AdbDevice[], wantTv: boolean) =>
  devices.find((d) => d.serial.startsWith("emulator-") && d.tv === wantTv)
    ?.serial;

/** A stable hash of the files that decide what a capture does, so a cached noise run is reused only while they are unchanged. */
export const hashFiles = (files: { path: string; content: string }[]) => {
  const hash = createHash("sha1");
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    hash.update(file.path).update("\0").update(file.content).update("\0");
  }
  return hash.digest("hex");
};

/** Where the noise run of a before build is cached. */
export const noiseKey = (beforeSha: string, flowsHash: string) =>
  `${shortSha(beforeSha)}-${flowsHash.slice(0, 8)}`;
