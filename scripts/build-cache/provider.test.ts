/**
 * @jest-environment node
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveBuildCache } from "./provider";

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

const cached = () =>
  path.join(home, ".streamyfin", "build-cache", tag, "app.apk");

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
  expect(fs.readdirSync(path.join(home, ".streamyfin", "build-cache"))).toEqual(
    [],
  );
});
