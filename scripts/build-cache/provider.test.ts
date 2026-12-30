/**
 * @jest-environment node
 */
import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fingerprint } from "./fingerprint";
import { calculateFingerprintHash, resolveBuildCache } from "./provider";

const APK = "apk bytes";
const HASH = "a".repeat(40);
const digest = `sha256:${createHash("sha256").update(APK).digest("hex")}`;
const tag = `android-phone-${HASH}`;

let home: string;
let requests: string[];

/** A registry in which only `publisher` has the build. */
const registry = (publisher: string, body = APK) =>
  jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.includes("/token?"))
      return url.includes(`${publisher}/`)
        ? Response.json({ token: "anonymous" })
        : new Response(null, { status: 403 });
    if (url.includes("/manifests/"))
      return Response.json({ layers: [{ digest }] });
    return new Response(body);
  });

const resolve = () =>
  resolveBuildCache({
    platform: "android",
    projectRoot: home,
    fingerprintHash: HASH,
    runOptions: {},
  });

const cache = () => path.join(home, ".streamyfin", "build-cache");
const cached = () => path.join(cache(), tag, "app.apk");

/** Puts a folder in the cache that was last used `hoursAgo`. */
const seed = (name: string, hoursAgo: number) => {
  const folder = path.join(cache(), name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "app.apk"), APK);
  const used = new Date(Date.now() - hoursAgo * 60 * 60 * 1000);
  fs.utimesSync(folder, used, used);
};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "build-cache-"));
  jest.spyOn(os, "homedir").mockReturnValue(home);
  jest.spyOn(console, "info").mockImplementation(() => {});
  requests = [];
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(home, { recursive: true, force: true });
});

it("downloads the upstream build once, then uses the local copy", async () => {
  registry("streamyfin");

  expect(await resolve()).toBe(cached());
  expect(fs.readFileSync(cached(), "utf8")).toBe(APK);

  requests = [];
  expect(await resolve()).toBe(cached());
  expect(requests).toEqual([]);
});

it("builds locally when nobody published the fingerprint", async () => {
  registry("someone-else");

  expect(await resolve()).toBeNull();
});

it("keeps nothing from a download that does not match its digest", async () => {
  registry("streamyfin", "truncated");

  expect(await resolve()).toBeNull();
  expect(fs.readdirSync(cache())).toEqual([]);
});

it.each(["a download", "a local copy"])(
  "keeps the three builds of a kind used last after %s",
  async (source) => {
    registry("streamyfin");
    // The oldest of all until this run uses it.
    if (source === "a local copy") seed(tag, 99);
    seed("android-phone-old", 3);
    seed("android-phone-recent", 1);
    seed("android-phone-older", 4);
    seed("android-phone-middle", 2);
    seed("android-tv-other-kind", 90);
    seed(".tmp-killed", 25);
    seed(".tmp-running", 1);

    expect(await resolve()).toBe(cached());

    expect(fs.readdirSync(cache()).sort()).toEqual([
      ".tmp-running",
      tag,
      "android-phone-middle",
      "android-phone-recent",
      "android-tv-other-kind",
    ]);
    // Marked as used, so the next cleanup keeps it.
    const { mtimeMs } = fs.statSync(path.join(cache(), tag));
    expect(Date.now() - mtimeMs).toBeLessThan(60 * 1000);
  },
);

it("still returns the build when the cleanup fails", async () => {
  registry("streamyfin");
  jest.spyOn(fs, "readdirSync").mockImplementationOnce(() => {
    throw new Error("EACCES");
  });

  expect(await resolve()).toBe(cached());
  expect(fs.readFileSync(cached(), "utf8")).toBe(APK);
  expect(console.info).toHaveBeenCalledWith(
    "[build cache] cleanup failed: EACCES",
  );
});

it.each([
  ["STREAMYFIN_FAKE_CAST_DEVICES", "1"],
  ["ORG_GRADLE_PROJECT_streamyfinFakeCastDevices", "true"],
])("builds locally with fake Cast devices (%s)", async (name, value) => {
  process.env[name] = value;
  try {
    expect(
      await calculateFingerprintHash({
        platform: "android",
        projectRoot: home,
        runOptions: {},
      }),
    ).toBeNull();
    expect(console.info).toHaveBeenCalledWith(
      "[build cache] building locally: fake Cast devices are on",
    );
  } finally {
    delete process.env[name];
  }
});

it("fingerprints without the Sentry token, as CI does", () => {
  const spawn = jest.spyOn(childProcess, "spawnSync").mockReturnValue({
    status: 0,
    stdout: JSON.stringify({ hash: HASH, sources: [{ id: "expoConfig" }] }),
  } as never);

  expect(fingerprint("android", false)).toBe(HASH);
  expect(spawn.mock.calls[0][2]?.env?.SENTRY_AUTH_TOKEN).toBe("");
});

it.each([
  ["--no-build-cache", { buildCache: false }, undefined],
  ["BUILD_CACHE=0", {}, "0"],
])("builds locally with %s", async (_, runOptions, env) => {
  if (env) process.env.BUILD_CACHE = env;
  try {
    expect(
      await calculateFingerprintHash({
        platform: "android",
        projectRoot: home,
        runOptions,
      }),
    ).toBeNull();
    expect(console.info).toHaveBeenCalledWith(
      "[build cache] building locally: turned off",
    );
  } finally {
    delete process.env.BUILD_CACHE;
  }
});

it("still returns the build when the staging folder cannot be removed", async () => {
  const fetch = registry("streamyfin");
  const answer = fetch.getMockImplementation();
  // Another run stores the build meanwhile, which leaves this one's staging.
  fetch.mockImplementation(async (input) => {
    if (String(input).includes("/blobs/")) seed(tag, 0);
    return answer!(input);
  });
  const remove = fs.rmSync;
  jest.spyOn(fs, "rmSync").mockImplementation((target, options) => {
    if (String(target).includes(".tmp-")) throw new Error("EACCES");
    remove(target, options);
  });

  expect(await resolve()).toBe(cached());
});

it.each(["1", "y", " TRUE "])(
  "reads %p as fake Cast devices, as Gradle does",
  async (value) => {
    process.env.ORG_GRADLE_PROJECT_streamyfinFakeCastDevices = value;
    try {
      expect(
        await calculateFingerprintHash({
          platform: "android",
          projectRoot: home,
          runOptions: {},
        }),
      ).toBeNull();
      expect(console.info).toHaveBeenCalledWith(
        "[build cache] building locally: fake Cast devices are on",
      );
    } finally {
      delete process.env.ORG_GRADLE_PROJECT_streamyfinFakeCastDevices;
    }
  },
);

it("keeps a build another run stores just before this one does", async () => {
  registry("streamyfin");
  const rename = fs.renameSync;
  jest.spyOn(fs, "renameSync").mockImplementationOnce((from, to) => {
    seed(tag, 0);
    rename(from, to);
  });
  const remove = jest.spyOn(fs, "rmSync");

  expect(await resolve()).toBe(cached());
  expect(remove).not.toHaveBeenCalledWith(
    path.join(cache(), tag),
    expect.anything(),
  );
  expect(fs.readdirSync(cache())).toEqual([tag]);
});
