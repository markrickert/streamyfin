/**
 * Expo build cache provider: `expo run` installs the debug build CI published
 * for this fingerprint and only compiles when there is none. See
 * docs/native-build-cache.md.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { homedir, machine } from "node:os";
import { basename, dirname, join } from "node:path";
import type {
  CalculateFingerprintHashProps,
  ResolveBuildCacheProps,
} from "expo/config";
import {
  BUILD_CACHE_KEPT_BUILDS,
  BUILD_CACHE_STALE_STAGING_MS,
  BUILD_CACHE_UPSTREAM_OWNER,
} from "../../constants/BuildCache";
import { buildTag, fingerprint } from "./fingerprint";
import { type Build, downloadBuild, findBuild } from "./registry";

const log = (message: string) => console.info(`[build cache] ${message}`);
const reason = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Why this run cannot use a CI build, or null when it can. */
function skipReason({ platform, runOptions }: CalculateFingerprintHashProps) {
  const options = runOptions as {
    buildCache?: boolean;
    configuration?: string;
    variant?: string;
  };
  const mode = options.configuration ?? options.variant ?? "debug";
  // `buildCache` is false when expo run gets --no-build-cache.
  if (process.env.BUILD_CACHE === "0" || options.buildCache === false)
    return "turned off";
  // A release build embeds its JS bundle; a debug one loads it from Metro.
  if (!/debug$/i.test(mode)) return "only debug builds are cached";
  // The fingerprint sees neither switch (iOS, Android), which change native code.
  if (
    process.env.STREAMYFIN_FAKE_CAST_DEVICES === "1" ||
    // The values Groovy's toBoolean() takes in the module's build.gradle.
    /^\s*(true|y|1)\s*$/i.test(
      process.env.ORG_GRADLE_PROJECT_streamyfinFakeCastDevices ?? "",
    )
  )
    return "fake Cast devices are on";
  if (platform === "ios" && machine() !== "arm64")
    return "CI builds simulator apps for Apple silicon only";
  return null;
}

/** Upstream first, then the fork `origin` points at. */
function owners(projectRoot: string): string[] {
  try {
    const origin = execFileSync("git", ["remote", "get-url", "origin"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    // An ssh:// URL may carry a port, as ssh.github.com:443 for port 443.
    const owner = /github\.com(?::\d+\/|[:/])([^/]+)\//
      .exec(origin)?.[1]
      .toLowerCase();
    if (owner && owner !== BUILD_CACHE_UPSTREAM_OWNER)
      return [BUILD_CACHE_UPSTREAM_OWNER, owner];
  } catch {}
  return [BUILD_CACHE_UPSTREAM_OWNER];
}

/**
 * Removes a staging folder. A failure must not replace the build or the local
 * fallback, and a later cleanup deletes what stays behind.
 */
function discard(staging: string) {
  try {
    rmSync(staging, { recursive: true, force: true });
  } catch (error) {
    log(`cleanup failed: ${reason(error)}`);
  }
}

/**
 * Moves a finished download into place. Another run may have stored the build
 * meanwhile and be installing it, so only a folder without one is replaced.
 */
function publish(staging: string, entry: string, binary: string) {
  try {
    renameSync(staging, entry);
  } catch {
    if (existsSync(binary)) return;
    rmSync(entry, { recursive: true, force: true });
    renameSync(staging, entry);
  }
}

/** Downloads `build` and unpacks it into the cache folder `entry`. */
async function store(
  build: Build,
  platform: ResolveBuildCacheProps["platform"],
  entry: string,
  binary: string,
) {
  const cache = dirname(entry);
  mkdirSync(cache, { recursive: true });
  // Staged beside the entry, so an interrupted run leaves no half a build.
  const staging = mkdtempSync(join(cache, ".tmp-"));
  try {
    if (platform === "ios") {
      const archive = join(staging, "app.tar.gz");
      await downloadBuild(build, archive);
      execFileSync("tar", ["-xf", archive, "-C", staging]);
      rmSync(archive);
    } else {
      await downloadBuild(build, join(staging, basename(binary)));
    }
    publish(staging, entry, binary);
  } finally {
    discard(staging);
  }
}

/** Marks `tag` as just used, then deletes what the cache no longer needs. */
function cleanUp(cache: string, tag: string) {
  const usedAt = (name: string) => statSync(join(cache, name)).mtimeMs;
  const remove = (name: string) =>
    rmSync(join(cache, name), { recursive: true, force: true });
  try {
    const now = new Date();
    utimesSync(join(cache, tag), now, now);
    const names = readdirSync(cache);
    const staleBefore = now.getTime() - BUILD_CACHE_STALE_STAGING_MS;
    for (const name of names)
      if (name.startsWith(".tmp-") && usedAt(name) < staleBefore) remove(name);
    const kind = tag.slice(0, tag.lastIndexOf("-") + 1);
    const older = names
      .filter((name) => name.startsWith(kind) && name !== tag)
      .sort((a, b) => usedAt(b) - usedAt(a))
      .slice(BUILD_CACHE_KEPT_BUILDS - 1);
    for (const name of older) {
      // Renamed first, so a killed cleanup leaves no half a build to install.
      renameSync(join(cache, name), join(cache, `.tmp-${name}`));
      remove(`.tmp-${name}`);
    }
  } catch (error) {
    log(`cleanup failed: ${reason(error)}`);
  }
}

export async function calculateFingerprintHash(
  props: CalculateFingerprintHashProps,
) {
  const skip = skipReason(props);
  if (skip) {
    log(`building locally: ${skip}`);
    return null;
  }
  try {
    return fingerprint(
      props.platform,
      process.env.EXPO_TV === "1",
      props.projectRoot,
    );
  } catch (error) {
    log(`building locally: ${reason(error)}`);
    return null;
  }
}

export async function resolveBuildCache({
  platform,
  projectRoot,
  fingerprintHash,
}: ResolveBuildCacheProps) {
  const tag = buildTag(platform, process.env.EXPO_TV === "1", fingerprintHash);
  const cache = join(homedir(), ".streamyfin", "build-cache");
  const entry = join(cache, tag);
  // A tar keeps the symlinks and file modes of a .app bundle.
  const name = platform === "ios" ? "Streamyfin.app" : "app.apk";
  const binary = join(entry, name);
  if (existsSync(binary)) {
    cleanUp(cache, tag);
    log(`using ${binary}`);
    return binary;
  }
  for (const owner of owners(projectRoot)) {
    try {
      const build = await findBuild(owner, tag);
      if (!build) continue;
      const size = `${Math.round(build.size / 1e6)} MB`;
      log(`downloading ${tag} (${size}) from ${owner}`);
      await store(build, platform, entry, binary);
      cleanUp(cache, tag);
      log(`using ${binary}`);
      return binary;
    } catch (error) {
      log(`${owner}: ${reason(error)}`);
    }
  }
  log(`building locally: no CI build for ${tag}`);
  return null;
}

// Only CI publishes, so a local build is never uploaded.
export async function uploadBuildCache() {
  return null;
}
