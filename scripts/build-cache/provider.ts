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
  renameSync,
  rmSync,
} from "node:fs";
import { homedir, machine } from "node:os";
import { join } from "node:path";
import type {
  CalculateFingerprintHashProps,
  ResolveBuildCacheProps,
} from "expo/config";
import { BUILD_CACHE_UPSTREAM_OWNER } from "../../constants/BuildCache";
import { buildTag, fingerprint } from "./fingerprint";
import { downloadBuild, findBuild } from "./registry";

const log = (message: string) => console.info(`[build cache] ${message}`);
const reason = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Why this run cannot use a CI build, or null when it can. */
function skipReason({ platform, runOptions }: CalculateFingerprintHashProps) {
  const options = runOptions as { configuration?: string; variant?: string };
  const mode = options.configuration ?? options.variant ?? "debug";
  if (process.env.STREAMYFIN_BUILD_CACHE === "0") return "turned off";
  // A release build embeds its JS bundle; a debug one loads it from Metro.
  if (!/debug$/i.test(mode)) return "only debug builds are cached";
  // The fingerprint does not see this switch, which changes the native code.
  if (process.env.STREAMYFIN_FAKE_CAST_DEVICES === "1")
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
    const owner = /github\.com[:/]([^/]+)\//.exec(origin)?.[1].toLowerCase();
    if (owner && owner !== BUILD_CACHE_UPSTREAM_OWNER)
      return [BUILD_CACHE_UPSTREAM_OWNER, owner];
  } catch {}
  return [BUILD_CACHE_UPSTREAM_OWNER];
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
    log(`using ${binary}`);
    return binary;
  }
  for (const owner of owners(projectRoot)) {
    let staging: string | undefined;
    try {
      const build = await findBuild(owner, tag);
      if (!build) continue;
      log(`downloading ${tag} from ${owner}`);
      mkdirSync(cache, { recursive: true });
      // Staged beside the entry, so an interrupted run leaves no half a build.
      staging = mkdtempSync(join(cache, ".tmp-"));
      if (platform === "ios") {
        const archive = join(staging, "app.tar");
        await downloadBuild(build, archive);
        execFileSync("tar", ["-xf", archive, "-C", staging]);
        rmSync(archive);
      } else {
        await downloadBuild(build, join(staging, name));
      }
      rmSync(entry, { recursive: true, force: true });
      renameSync(staging, entry);
      log(`using ${binary}`);
      return binary;
    } catch (error) {
      log(`${owner}: ${reason(error)}`);
    } finally {
      if (staging) rmSync(staging, { recursive: true, force: true });
    }
  }
  log(`building locally: no CI build for ${tag}`);
  return null;
}

// Only CI publishes, so a local build is never uploaded.
export async function uploadBuildCache() {
  return null;
}
