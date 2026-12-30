/**
 * The one fingerprint used both to publish a debug build in CI and to look it up
 * locally, so the two cannot drift apart.
 */
import { spawnSync } from "node:child_process";

export type Platform = "ios" | "android";

export function fingerprint(
  platform: Platform,
  tv: boolean,
  projectRoot = process.cwd(),
): string {
  const cli = require.resolve("@expo/fingerprint/bin/cli.js", {
    paths: [projectRoot],
  });
  // As build-apps.yml: targets/ and scripts/ios hold no Android code.
  const ignore =
    platform === "android"
      ? ["--ignore-path", "scripts/ios/**/*", "--ignore-path", "targets/**/*"]
      : [];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    EXPO_TV: tv ? "1" : "0",
    // Adds the workflow that compiles these builds, see fingerprint.config.js.
    BUILD_CACHE_FINGERPRINT: "1",
    // CI has no Sentry token, and app.config.ts changes with one. Empty rather
    // than unset, so a .env file cannot bring it back.
    SENTRY_AUTH_TOKEN: "",
  };
  // expo run lists here the keys it read from .env files. The fingerprint would
  // drop them, the empty token included, and read the files again.
  delete env.__EXPO_ENV_LOADED;
  const result = spawnSync(
    "node",
    [cli, "fingerprint:generate", "--platform", platform, ...ignore],
    {
      cwd: projectRoot,
      env,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (result.status !== 0)
    throw new Error(`fingerprint failed: ${result.stderr?.trim()}`);
  const { hash, sources } = JSON.parse(result.stdout);
  // The fingerprint drops a source it cannot read without a word, and a hash
  // without the Expo config would match builds it should not.
  if (!sources.some((source: { id?: string }) => source.id === "expoConfig"))
    throw new Error("the fingerprint has no Expo config");
  return hash;
}

export const buildTag = (platform: Platform, tv: boolean, hash: string) =>
  `${platform}-${tv ? "tv" : "phone"}-${hash}`;
