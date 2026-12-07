import { ADB_PROBE_TIMEOUT_MS } from "../../constants/BuildCache";
import { deviceAbis } from "./android-abi";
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
