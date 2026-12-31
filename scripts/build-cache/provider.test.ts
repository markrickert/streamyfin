/**
 * @jest-environment node
 */
import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as limits from "../../constants/BuildCache";
import { fingerprint } from "./fingerprint";
import { calculateFingerprintHash, resolveBuildCache } from "./provider";
import { findBuild } from "./registry";

const APK = "apk bytes";
const HASH = "a".repeat(40);
const APK_SIZE = 322_000_000;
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
      return Response.json({ layers: [{ digest, size: APK_SIZE }] });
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

it.each<[string, string]>([
  ["https://github.com/Me/streamyfin.git", "me"],
  ["git@github.com:me/streamyfin.git", "me"],
  ["ssh://git@github.com/me/streamyfin.git", "me"],
  // The port must not pass for the owner: github.com/22 and /443 are accounts.
  ["ssh://git@github.com:22/me/streamyfin.git", "me"],
  ["ssh://git@ssh.github.com:443/me/streamyfin.git", "me"],
])("asks upstream, then the owner of %s", async (origin, owner) => {
  registry("nobody");
  jest.spyOn(childProcess, "execFileSync").mockReturnValue(`${origin}\n`);

  expect(await resolve()).toBeNull();
  expect(requests.map((url) => /repository:([^/]+)\//.exec(url)?.[1])).toEqual([
    "streamyfin",
    owner,
  ]);
});

it("builds locally when nobody published the fingerprint", async () => {
  registry("someone-else");

  expect(await resolve()).toBeNull();
});

// What ghcr.io answers without a sign-in: 401 for a private package, 403 for one
// that does not exist.
it("tells a private package from one that does not exist", async () => {
  const answer = (status: number) =>
    jest
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(null, { status }));

  answer(403);
  expect(await findBuild("streamyfin", tag)).toBeNull();
  answer(401);
  await expect(findBuild("streamyfin", tag)).rejects.toThrow(
    "ghcr.io/streamyfin/streamyfin-build-cache needs a sign-in",
  );
});

describe("a slow download", () => {
  /** Resolves with a body that `send` writes, and that ends when aborted. */
  const resolveFrom = (
    send: (body: ReadableStreamDefaultController<Uint8Array>) => void,
  ) => {
    const fetch = registry("streamyfin");
    const answer = fetch.getMockImplementation();
    fetch.mockImplementation(async (input, init) => {
      if (!String(input).includes("/blobs/")) return answer!(input);
      return new Response(
        new ReadableStream({
          start(body) {
            init?.signal?.addEventListener("abort", () =>
              body.error(init.signal?.reason),
            );
            send(body);
          },
        }),
      );
    });
    return resolve();
  };

  beforeEach(() => {
    jest.replaceProperty(limits, "BUILD_CACHE_STALL_TIMEOUT_MS", 300 as never);
  });

  it("goes on for as long as data comes in", async () => {
    // 900 ms in all, three times the limit, and never 300 ms without a byte.
    const file = await resolveFrom((body) => {
      const bytes = [...Buffer.from(APK)];
      const timer = setInterval(() => {
        const byte = bytes.shift();
        if (byte) return body.enqueue(Uint8Array.of(byte));
        clearInterval(timer);
        body.close();
      }, 100);
    });

    expect(file).toBe(cached());
    expect(fs.readFileSync(cached(), "utf8")).toBe(APK);
  });

  it("gives up once nothing comes in", async () => {
    const file = await resolveFrom((body) => body.enqueue(Buffer.from("apk")));

    expect(file).toBeNull();
    expect(console.info).toHaveBeenCalledWith(
      "[build cache] streamyfin: no data for 0.3 s",
    );
    expect(fs.readdirSync(cache())).toEqual([]);
  });

  it("says how much it downloads", async () => {
    registry("streamyfin");
    await resolve();

    expect(console.info).toHaveBeenCalledWith(
      `[build cache] downloading ${tag} (322 MB) from streamyfin`,
    );
  });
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

const CAST_ON = "fake Cast devices are on";
const GRADLE_CAST = "ORG_GRADLE_PROJECT_streamyfinFakeCastDevices";

it.each<[string, Record<string, string>, object, string]>([
  ["--no-build-cache", {}, { buildCache: false }, "turned off"],
  ["BUILD_CACHE=0", { BUILD_CACHE: "0" }, {}, "turned off"],
  ["fake iOS Cast", { STREAMYFIN_FAKE_CAST_DEVICES: "1" }, {}, CAST_ON],
  ["Gradle Cast true", { [GRADLE_CAST]: "true" }, {}, CAST_ON],
  ["Gradle Cast 1", { [GRADLE_CAST]: "1" }, {}, CAST_ON],
  ["Gradle Cast y", { [GRADLE_CAST]: "y" }, {}, CAST_ON],
  ["Gradle Cast TRUE", { [GRADLE_CAST]: " TRUE " }, {}, CAST_ON],
])("builds locally with %s", async (_, env, runOptions, why) => {
  jest.replaceProperty(process, "env", { ...process.env, ...env });

  expect(
    await calculateFingerprintHash({
      platform: "android",
      projectRoot: home,
      runOptions,
    }),
  ).toBeNull();
  expect(console.info).toHaveBeenCalledWith(
    `[build cache] building locally: ${why}`,
  );
});

it("fingerprints without the Sentry token, as CI does", () => {
  // Set by expo run once it has read .env.local. The fingerprint would drop the
  // keys it lists, then read the token from the file again.
  jest.replaceProperty(process, "env", {
    ...process.env,
    __EXPO_ENV_LOADED: '["SENTRY_AUTH_TOKEN"]',
  });
  const spawn = jest.spyOn(childProcess, "spawnSync").mockReturnValue({
    status: 0,
    stdout: JSON.stringify({ hash: HASH, sources: [{ id: "expoConfig" }] }),
  } as never);

  expect(fingerprint("android", false)).toBe(HASH);
  const env = spawn.mock.calls[0][2]?.env;
  expect(env?.SENTRY_AUTH_TOKEN).toBe("");
  expect(env).not.toHaveProperty("__EXPO_ENV_LOADED");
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
