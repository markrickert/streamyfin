import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ADB_PROBE_TIMEOUT_MS } from "../../constants/BuildCache";
import { deviceAbis, resolveLatestBuildToolsDir } from "./android-abi";
import type { RunProcess } from "./process";

const run: RunProcess = (_cmd, args, { env }) => {
  expect(env.ANDROID_SERIAL).toBeUndefined();
  let out =
    "List of devices attached\nemulator-5554 device model:Phone\n0123456789ABCDEF device model:Phone\nother offline";
  if (args.includes("getprop"))
    out = args[1] === "emulator-5554" ? "x86_64,x86" : "arm64-v8a,armeabi-v7a";
  if (args.includes("avd")) out = "Test_AVD\nOK";
  return { status: 0, stdout: out, stderr: "" };
};
it("covers every possible selection even when ANDROID_SERIAL is set", () => {
  expect(
    deviceAbis(undefined, { ANDROID_SERIAL: "emulator-5554" }, run),
  ).toEqual(["x86_64", "arm64-v8a"]);
});
it("prefers an exact serial, resolves an AVD name and rejects ambiguous models", () => {
  expect(deviceAbis("0123456789ABCDEF", {}, run)).toEqual(["arm64-v8a"]);
  expect(deviceAbis("Test_AVD", {}, run)).toEqual(["x86_64"]);
  expect(() => deviceAbis("Phone", {}, run)).toThrow(/Ambiguous/);
  expect(() =>
    deviceAbis(undefined, {}, () => ({ status: 0, stdout: "", stderr: "" })),
  ).toThrow(/online/);
});

it("bounds every probe when resolving a named AVD", () => {
  const probe = jest.fn(run);
  expect(deviceAbis("Test_AVD", {}, probe)).toEqual(["x86_64"]);
  expect(
    probe.mock.calls.map(([, args, { timeout }]) => [args, timeout]),
  ).toEqual([
    [["devices", "-l"], ADB_PROBE_TIMEOUT_MS],
    [["-s", "emulator-5554", "emu", "avd", "name"], ADB_PROBE_TIMEOUT_MS],
    [
      ["-s", "emulator-5554", "shell", "getprop", "ro.product.cpu.abilist"],
      ADB_PROBE_TIMEOUT_MS,
    ],
  ]);
});

it.each(["devices", "emu", "getprop"])(
  "rejects valid output when the %s probe times out",
  (stage) => {
    const probe: RunProcess = (cmd, args, options) => {
      const result = run(cmd, args, options);
      return args.includes(stage)
        ? { ...result, status: null, stderr: "ETIMEDOUT" }
        : result;
    };
    expect(() => deviceAbis("Test_AVD", {}, probe)).toThrow(
      "Unable to query Android device",
    );
  },
);

describe("resolveLatestBuildToolsDir", () => {
  let dir: string;
  const sdk = (name: string, versions: string[]) => {
    const home = join(dir, name);
    mkdirSync(join(home, "build-tools"), { recursive: true });
    for (const version of versions)
      mkdirSync(join(home, "build-tools", version));
    return home;
  };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "android-abi-test-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("selects the newest version by numeric sort (37.0.0 > 36.0.0 > 9.0.0)", () => {
    const home = sdk("sdk", ["9.0.0", "36.0.0", "37.0.0"]);
    expect(resolveLatestBuildToolsDir({ ANDROID_HOME: home })).toEqual({
      ok: true,
      dir: join(home, "build-tools", "37.0.0"),
    });
  });

  it("falls back to ANDROID_SDK_ROOT when ANDROID_HOME is unset", () => {
    const home = sdk("sdk", ["36.0.0"]);
    expect(resolveLatestBuildToolsDir({ ANDROID_SDK_ROOT: home })).toEqual({
      ok: true,
      dir: join(home, "build-tools", "36.0.0"),
    });
  });

  it("falls through to ANDROID_SDK_ROOT when ANDROID_HOME lacks build-tools", () => {
    const empty = join(dir, "empty");
    mkdirSync(empty);
    const home = sdk("sdk", ["36.0.0"]);
    expect(
      resolveLatestBuildToolsDir({
        ANDROID_HOME: empty,
        ANDROID_SDK_ROOT: home,
      }),
    ).toEqual({ ok: true, dir: join(home, "build-tools", "36.0.0") });
  });

  it("names build-tools when no version is installed", () => {
    const result = resolveLatestBuildToolsDir({
      ANDROID_SDK_ROOT: sdk("sdk", []),
    });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(/build-tools/i);
  });
});
