import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ADB_PROBE_TIMEOUT_MS } from "../../constants/BuildCache";
import { childEnvironment, defaultRun, type RunProcess } from "./process";

export const sdkRoots = (env: Record<string, string | undefined>) => {
  const configured = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT].filter(
    (p): p is string => !!p,
  );
  return configured.length
    ? configured
    : [
        process.platform === "darwin"
          ? join(homedir(), "Library/Android/sdk")
          : process.platform === "win32"
            ? join(env.LOCALAPPDATA ?? homedir(), "Android/Sdk")
            : join(homedir(), "Android/Sdk"),
      ];
};

export function deviceAbis(
  device: string | boolean | undefined,
  env: Record<string, string | undefined>,
  run: RunProcess = defaultRun,
) {
  const adb =
    sdkRoots(env)
      .map((root) =>
        join(
          root,
          "platform-tools",
          process.platform === "win32" ? "adb.exe" : "adb",
        ),
      )
      .find((p) => existsSync(p)) ?? "adb";
  const child = childEnvironment(env);
  delete child.ANDROID_SERIAL;
  // A stalled ADB probe must let the provider fall back to a local build.
  const query = (args: string[]) => {
    const r = run(adb, args, { env: child, timeout: ADB_PROBE_TIMEOUT_MS });
    if (r.status !== 0) throw new Error("Unable to query Android device");
    return r.stdout.trim();
  };
  const devices = query(["devices", "-l"])
    .split(/\r?\n/)
    .map((line) => line.match(/^(\S+)\s+device(?:\s+(.*))?$/))
    .filter((m) => m !== null)
    .map((m) => ({ serial: m[1], model: m[2]?.match(/\bmodel:(\S+)/)?.[1] }));
  let candidates = devices;
  if (typeof device === "string") {
    const exact = devices.find((d) => d.serial === device);
    candidates = exact
      ? [exact]
      : devices.filter((d) => {
          if (d.model === device || d.model?.replaceAll("_", " ") === device)
            return true;
          if (!d.serial.startsWith("emulator-")) return false;
          return (
            query(["-s", d.serial, "emu", "avd", "name"]).split(/\r?\n/)[0] ===
            device
          );
        });
    if (candidates.length !== 1)
      throw new Error("Ambiguous or unknown Android device");
  }
  if (!candidates.length) throw new Error("No online Android device");
  return [
    ...new Set(
      candidates.map((d) => {
        const primary = query([
          "-s",
          d.serial,
          "shell",
          "getprop",
          "ro.product.cpu.abilist",
        ]).split(",")[0];
        if (!/^[\w-]+$/.test(primary))
          throw new Error("Unknown primary Android ABI");
        return primary;
      }),
    ),
  ];
}
