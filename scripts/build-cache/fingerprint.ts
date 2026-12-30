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
      ? ["scripts/ios/**/*", "targets/**/*"].flatMap((path) => [
          "--ignore-path",
          path,
        ])
      : [];
  const result = spawnSync(
    "node",
    [cli, "fingerprint:generate", "--platform", platform, ...ignore],
    {
      cwd: projectRoot,
      // CI has no Sentry token, and app.config.ts changes with one. Empty rather
      // than unset, so a .env file cannot bring it back.
      env: { ...process.env, EXPO_TV: tv ? "1" : "0", SENTRY_AUTH_TOKEN: "" },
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
