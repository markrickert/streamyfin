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

it("bounds only the getprop probe and rejects a timed-out ABI result", () => {
  const probe: RunProcess = (cmd, args, options) => {
    if (args.includes("getprop")) {
      expect(options.timeout).toBe(5_000);
      return { status: null, stdout: "x86_64", stderr: "ETIMEDOUT" };
    }
    expect(options.timeout).toBeUndefined();
    return run(cmd, args, options);
  };
  expect(() => deviceAbis("Test_AVD", {}, probe)).toThrow(
    "Unable to query Android device",
  );
});
