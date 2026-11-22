#!/usr/bin/env bun
/**
 * One command per platform for the screenshot comparison.
 *
 *   bun e2e/suites/screenshots/shots.ts doctor [--platform <p>]
 *   bun e2e/suites/screenshots/shots.ts run --platform <p> --before <ref> --after <ref>
 *       [--device <id>] [--out <dir>] [--fresh] [--no-repack] [--no-seerr] [--keep-worktrees]
 *   bun e2e/suites/screenshots/shots.ts clean [--builds]
 *
 * Platforms: ios, android, android-tv, apple-tv. The procedure and the reasons are in
 * docs/testing/screenshot-comparison.md.
 *
 * What makes a run fast:
 * - Builds are cached by commit under e2e/reports/shots/builds, so the `before` build of a stable
 *   branch is built once.
 * - When two commits have the same `@expo/fingerprint` hash their native code is the same, and the
 *   second build is a repack of the first one's binary with the commit's JS (`@expo/repack-app`, as
 *   CI does): about 30 seconds, against minutes for Gradle or Xcode, and it needs no prebuild.
 * - The noise run of a `before` build is cached with it, until the flows change.
 * - Nothing signs in twice: installing over a build keeps the session, and the flows sign in only
 *   when the app is signed out.
 */
import { type SpawnOptions, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  type AdbDevice,
  type CachedBuild,
  findRepackSource,
  hashFiles,
  isPlatform,
  noiseKey,
  PLATFORMS,
  type Platform,
  parseBootedIphone,
  pickEmulator,
  shortSha,
} from "./shots-lib";

const suite = import.meta.dir;
const root = path.resolve(suite, "../../..");
const cache = path.join(root, "e2e/reports/shots");
const logs = path.join(cache, "logs");

/** Disk a run needs free before it starts: a worktree and a native build take about 10 GiB each. */
const MIN_FREE_GIB = 25;

class Failure extends Error {}

function parseFlags(argv: string[]) {
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Failure(`Unexpected argument ${arg}`);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) flags[arg.slice(2)] = true;
    else {
      flags[arg.slice(2)] = next;
      i++;
    }
  }
  return flags;
}

function text(command: string, args: string[], options: SpawnOptions = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    ...options,
  } as never);
  return {
    ok: result.status === 0,
    out: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
  };
}

/** Runs a command, writing its output to a log, and fails with the log's tail. */
function run(
  name: string,
  command: string,
  args: string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
) {
  fs.mkdirSync(logs, { recursive: true });
  const log = path.join(logs, `${name}.log`);
  const fd = fs.openSync(log, "w");
  console.log(`  ${name} (log: ${path.relative(root, log)})`);
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? root,
      env: { ...process.env, ...options.env },
      stdio: ["ignore", fd, fd],
    });
    child.on("error", reject);
    child.on("close", (code) => {
      fs.closeSync(fd);
      if (code === 0) return resolve();
      const tail = fs
        .readFileSync(log, "utf8")
        .split("\n")
        .slice(-25)
        .join("\n");
      reject(new Failure(`${name} failed (exit ${code}):\n${tail}`));
    });
  });
}

const git = (...args: string[]) => text("git", args, { cwd: root });

/** Whether a variable is in the shell or in .env.local, the two places run.sh and tvos.sh read. */
function envHas(name: string) {
  if (process.env[name]) return true;
  const file = path.join(suite, ".env.local");
  return (
    fs.existsSync(file) &&
    new RegExp(`^${name}=.+`, "m").test(fs.readFileSync(file, "utf8"))
  );
}

function resolveRef(ref: string) {
  const result = git("rev-parse", "--verify", `${ref}^{commit}`);
  if (!result.ok) throw new Failure(`Unknown ref ${ref}: ${result.out}`);
  return result.out;
}

function freeGib() {
  const df = text("df", ["-k", root]).out.split("\n").pop() ?? "";
  return Number(df.split(/\s+/)[3]) / 1024 / 1024;
}

function adbDevices(): AdbDevice[] {
  return text("adb", ["devices"])
    .out.split("\n")
    .slice(1)
    .map((line) => line.split("\t"))
    .filter(([, state]) => state === "device")
    .map(([serial]) => ({
      serial,
      tv: /leanback/.test(
        text("adb", ["-s", serial, "shell", "pm", "list", "features"]).out,
      ),
    }));
}

function selectDevice(platform: Platform, flag?: string) {
  if (flag) return flag;
  if (platform === "apple-tv") return undefined;
  if (platform === "ios") {
    const udid = parseBootedIphone(
      text("xcrun", ["simctl", "list", "devices", "booted"]).out,
    );
    if (!udid)
      throw new Failure(
        "No booted iPhone simulator. Boot one, or pass --device.",
      );
    return udid;
  }
  const serial = pickEmulator(adbDevices(), PLATFORMS[platform].tv);
  if (!serial) {
    throw new Failure(
      `No ${PLATFORMS[platform].tv ? "Android TV" : "Android phone"} emulator is running. Start one, or pass --device. A physical device is never picked by default.`,
    );
  }
  return serial;
}

// ---------------------------------------------------------------------------------------------
// Builds

const buildDir = (platform: Platform, sha: string) =>
  path.join(cache, "builds", platform, sha);
const artifactPath = (platform: Platform, sha: string) =>
  path.join(buildDir(platform, sha), PLATFORMS[platform].artifact);

function cachedBuilds(platform: Platform): CachedBuild[] {
  const dir = path.join(cache, "builds", platform);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((sha) => fs.existsSync(path.join(dir, sha, "fingerprint")))
    .map((sha) => ({
      sha,
      fingerprint: fs
        .readFileSync(path.join(dir, sha, "fingerprint"), "utf8")
        .trim(),
    }));
}

const worktreePath = (sha: string, tv: boolean) =>
  path.join(
    path.dirname(root),
    `streamyfin-shots-${shortSha(sha)}-${tv ? "tv" : "phone"}`,
  );

async function ensureWorktree(sha: string, tv: boolean) {
  const wt = worktreePath(sha, tv);
  if (!fs.existsSync(wt)) {
    const added = git("worktree", "add", "--detach", wt, sha);
    if (!added.ok) throw new Failure(`git worktree add failed: ${added.out}`);
  }
  if (!fs.existsSync(path.join(wt, "node_modules"))) {
    await run(`install-${shortSha(sha)}-${tv ? "tv" : "phone"}`, "bun", ["i"], {
      cwd: wt,
    });
  }
  return wt;
}

/** The native fingerprint, taken on a checkout that has not been prebuilt. */
function fingerprint(wt: string, tv: boolean) {
  const result = text(
    "bun",
    [
      "-e",
      'import { createFingerprintAsync } from "@expo/fingerprint"; console.log((await createFingerprintAsync(process.cwd())).hash)',
    ],
    { cwd: wt, env: { ...process.env, EXPO_TV: tv ? "1" : "0" } },
  );
  const hash = result.out.split("\n").pop() ?? "";
  if (!result.ok || !/^[0-9a-f]{40}$/.test(hash)) {
    throw new Failure(`Could not fingerprint ${wt}: ${result.out}`);
  }
  return hash;
}

interface Prepared {
  label: string;
  sha: string;
  wt: string;
  fingerprint: string;
}

/**
 * A commit ready to be obtained. A cached build needs no checkout: its fingerprint is on file, so a
 * run whose builds are all cached makes no worktree and installs nothing.
 */
async function prepare(
  label: string,
  sha: string,
  platform: Platform,
  rebuild: boolean,
): Promise<Prepared> {
  const cachedFingerprint = path.join(buildDir(platform, sha), "fingerprint");
  if (
    !rebuild &&
    fs.existsSync(artifactPath(platform, sha)) &&
    fs.existsSync(cachedFingerprint)
  ) {
    return {
      label,
      sha,
      wt: "",
      fingerprint: fs.readFileSync(cachedFingerprint, "utf8").trim(),
    };
  }
  const wt = await ensureWorktree(sha, PLATFORMS[platform].tv);
  return {
    label,
    sha,
    wt,
    fingerprint: fingerprint(wt, PLATFORMS[platform].tv),
  };
}

function androidBuildTools() {
  const home = process.env.ANDROID_HOME;
  if (!home) throw new Failure("ANDROID_HOME is not set");
  const dirs = fs
    .readdirSync(path.join(home, "build-tools"))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return path.join(home, "build-tools", dirs[dirs.length - 1]);
}

async function fullBuild(platform: Platform, p: Prepared, out: string) {
  const { tv } = PLATFORMS[platform];
  const env = { EXPO_TV: tv ? "1" : "0", NODE_ENV: "production" };
  const tag = `${platform}-${shortSha(p.sha)}`;
  await run(
    `prebuild-${tag}`,
    "bun",
    ["run", tv ? "prebuild:tv" : "prebuild"],
    { cwd: p.wt, env },
  );
  fs.mkdirSync(out, { recursive: true });
  const target = path.join(out, PLATFORMS[platform].artifact);
  if (platform === "ios") {
    fs.mkdirSync(path.join(p.wt, "shots-out"), { recursive: true });
    const app = path.join(p.wt, "shots-out/ios.app");
    await run(
      `build-${tag}`,
      "bun",
      [
        "scripts/ios/build-ios.ts",
        "--production",
        "--simulator",
        "--output",
        app,
      ],
      { cwd: p.wt, env },
    );
    fs.cpSync(app, target, { recursive: true });
  } else if (platform === "apple-tv") {
    // build-ios.ts passes -sdk iphonesimulator, which cannot build a tvOS app.
    const derived = path.join(p.wt, "shots-out/DerivedData");
    await run(
      `build-${tag}`,
      "xcodebuild",
      [
        "-workspace",
        "ios/Streamyfin.xcworkspace",
        "-scheme",
        "Streamyfin",
        "-configuration",
        "Release",
        "-sdk",
        "appletvsimulator",
        "-derivedDataPath",
        derived,
        "ONLY_ACTIVE_ARCH=NO",
        "CODE_SIGNING_ALLOWED=NO",
        "build",
      ],
      { cwd: p.wt, env },
    );
    fs.cpSync(
      path.join(
        derived,
        "Build/Products/Release-appletvsimulator/Streamyfin.app",
      ),
      target,
      { recursive: true },
    );
    fs.rmSync(derived, { recursive: true, force: true });
  } else {
    await run(`build-${tag}`, "./gradlew", ["assembleRelease"], {
      cwd: path.join(p.wt, "android"),
      env,
    });
    fs.copyFileSync(
      path.join(p.wt, "android/app/build/outputs/apk/release/app-release.apk"),
      target,
    );
  }
}

async function repack(
  platform: Platform,
  p: Prepared,
  source: string,
  out: string,
) {
  const { tv, apple } = PLATFORMS[platform];
  const env = {
    EXPO_TV: tv ? "1" : "0",
    NODE_ENV: "production",
    REPACK_IOS_BUILD_NUMBER: "1",
  };
  const tag = `${platform}-${shortSha(p.sha)}`;
  const work = fs.mkdtempSync(path.join(cache, "repack-"));
  fs.mkdirSync(out, { recursive: true });
  const target = path.join(out, PLATFORMS[platform].artifact);
  try {
    if (!apple) {
      await run(
        `repack-${tag}`,
        "bun",
        [
          path.join(root, "scripts/ci/repack-android.ts"),
          source,
          androidBuildTools(),
          target,
          path.join(work, "work"),
        ],
        { cwd: p.wt, env },
      );
    } else {
      // repack-app takes an IPA: a simulator .app goes in a Payload folder and comes out of one.
      fs.mkdirSync(path.join(work, "Payload"));
      fs.cpSync(source, path.join(work, "Payload/Streamyfin.app"), {
        recursive: true,
      });
      await run(`zip-${tag}`, "zip", ["-qr", "source.ipa", "Payload"], {
        cwd: work,
      });
      await run(
        `repack-${tag}`,
        "bun",
        [
          path.join(root, "node_modules/@expo/repack-app/bin/cli.js"),
          "-p",
          "ios",
          "--source-app",
          path.join(work, "source.ipa"),
          "-w",
          path.join(work, "work"),
          "-o",
          path.join(work, "out.ipa"),
          ".",
        ],
        { cwd: p.wt, env },
      );
      fs.mkdirSync(path.join(work, "unz"));
      await run(`unzip-${tag}`, "unzip", [
        "-q",
        path.join(work, "out.ipa"),
        "-d",
        path.join(work, "unz"),
      ]);
      fs.cpSync(path.join(work, "unz/Payload/Streamyfin.app"), target, {
        recursive: true,
      });
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** The build of a commit: from the cache, repacked from a build with the same native code, or built. */
async function obtain(
  platform: Platform,
  p: Prepared,
  flags: Record<string, string | true>,
) {
  const dir = buildDir(platform, p.sha);
  const artifact = artifactPath(platform, p.sha);
  if (fs.existsSync(artifact) && !flags.rebuild) {
    console.log(`  ${p.label}: cached build of ${shortSha(p.sha)}`);
    return artifact;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  const source = flags["no-repack"]
    ? undefined
    : findRepackSource(cachedBuilds(platform), p.fingerprint, p.sha);
  const started = Date.now();
  if (source) {
    console.log(
      `  ${p.label}: same native code as ${shortSha(source.sha)}, repacking its binary with this JS`,
    );
    await repack(platform, p, artifactPath(platform, source.sha), dir);
    fs.writeFileSync(path.join(dir, "how"), `repack from ${source.sha}\n`);
  } else {
    console.log(`  ${p.label}: native code is new, building (minutes)`);
    await fullBuild(platform, p, dir);
    fs.writeFileSync(path.join(dir, "how"), "build\n");
  }
  fs.writeFileSync(path.join(dir, "fingerprint"), `${p.fingerprint}\n`);
  console.log(
    `  ${p.label}: ready in ${Math.round((Date.now() - started) / 1000)} s`,
  );
  return artifact;
}

// ---------------------------------------------------------------------------------------------
// Capture

function flowsHash() {
  const files: { path: string; content: string }[] = [];
  const add = (file: string) =>
    files.push({
      path: path.relative(root, file),
      content: fs.readFileSync(file, "utf8"),
    });
  for (const name of fs.readdirSync(path.join(suite, "flows")))
    add(path.join(suite, "flows", name));
  add(path.join(suite, "run.sh"));
  add(path.join(suite, "tvos.sh"));
  return hashFiles(files);
}

async function install(
  platform: Platform,
  device: string | undefined,
  app: string,
) {
  if (platform === "ios") {
    await run("install-ios", "xcrun", [
      "simctl",
      "install",
      device as string,
      app,
    ]);
  } else if (platform === "apple-tv") {
    await run("install-apple-tv", path.join(suite, "tvos.sh"), [
      "install",
      app,
    ]);
  } else {
    const attempt = text("adb", ["-s", device as string, "install", "-r", app]);
    if (attempt.ok) return;
    if (!/UPDATE_INCOMPATIBLE/.test(attempt.out))
      throw new Failure(`adb install failed: ${attempt.out}`);
    // Another signing key: the old build must go, and its session with it.
    text("adb", [
      "-s",
      device as string,
      "uninstall",
      "com.fredrikburmester.streamyfin",
    ]);
    await run("install-android", "adb", [
      "-s",
      device as string,
      "install",
      app,
    ]);
  }
}

async function flow(name: string, out: string, device: string | undefined) {
  await run(`flow-${name}-${path.basename(out)}`, path.join(suite, "run.sh"), [
    name,
    out,
    ...(device ? [device] : []),
  ]);
}

/**
 * The demo server answers "Server unreachable" now and then, and the app keeps that screen until it
 * is relaunched, so one failed capture is tried again before the run gives up.
 */
async function withRetry(label: string, attempt: () => Promise<void>) {
  try {
    await attempt();
  } catch (error) {
    console.log(
      `  ${label} failed, trying once more: ${String(error instanceof Error ? error.message.split("\n")[0] : error)}`,
    );
    await attempt();
  }
}

async function captureScreens(
  platform: Platform,
  device: string | undefined,
  out: string,
  opts: { fresh: boolean; seerr: boolean },
) {
  fs.mkdirSync(out, { recursive: true });
  if (platform === "apple-tv") {
    await run(
      `tvos-screens-${path.basename(out)}`,
      path.join(suite, "tvos.sh"),
      ["screens", out],
    );
    return;
  }
  const boot = `${out}-boot`;
  if (platform === "android-tv") {
    await flow(
      opts.fresh ? "bootstrap-login-tv" : "ensure-login-tv",
      boot,
      device,
    );
    await flow("tv", out, device);
    return;
  }
  await flow(
    opts.fresh ? "bootstrap-login-mobile" : "ensure-login-mobile",
    boot,
    device,
  );
  if (opts.seerr) await flow("ensure-seerr-mobile", boot, device);
  await flow("mobile", out, device);
  if (opts.seerr) await flow("seerr-mobile", out, device);
}

// ---------------------------------------------------------------------------------------------
// Commands

async function runCommand(flags: Record<string, string | true>) {
  const platform = String(flags.platform);
  if (!isPlatform(platform))
    throw new Failure(
      "--platform must be ios, android, android-tv or apple-tv",
    );
  if (typeof flags.before !== "string" || typeof flags.after !== "string")
    throw new Failure("--before <ref> and --after <ref> are required");
  const spec = PLATFORMS[platform];
  const beforeSha = resolveRef(flags.before);
  const afterSha = resolveRef(flags.after);
  if (beforeSha === afterSha)
    throw new Failure("--before and --after are the same commit");
  if (freeGib() < MIN_FREE_GIB)
    throw new Failure(
      `Under ${MIN_FREE_GIB} GiB free: a native build needs room. Run \`shots.ts clean\`.`,
    );

  const device = selectDevice(
    platform,
    typeof flags.device === "string" ? flags.device : undefined,
  );
  const seerr = !spec.tv && !flags["no-seerr"] && envHas("MAESTRO_SEERR_URL");
  const out =
    typeof flags.out === "string"
      ? path.resolve(flags.out)
      : path.join(
          cache,
          "runs",
          platform,
          `${shortSha(afterSha)}-vs-${shortSha(beforeSha)}`,
        );
  const fresh = Boolean(flags.fresh);
  const t0 = Date.now();
  console.log(
    `${platform}: ${flags.before} (${shortSha(beforeSha)}) vs ${flags.after} (${shortSha(afterSha)}), device ${device ?? "auto"}\nBuilds`,
  );

  const [before, after] = await Promise.all([
    prepare("before", beforeSha, platform, Boolean(flags.rebuild)),
    prepare("after", afterSha, platform, Boolean(flags.rebuild)),
  ]);
  let apps: [string, string];
  if (before.fingerprint === after.fingerprint) {
    // One binary serves both: build the first, repack the second from it.
    const b = await obtain(platform, before, flags);
    apps = [b, await obtain(platform, after, flags)];
  } else {
    apps = await Promise.all([
      obtain(platform, before, flags),
      obtain(platform, after, flags),
    ]);
  }
  if (!flags["keep-worktrees"]) {
    for (const p of [before, after].filter((p) => p.wt)) {
      git("worktree", "remove", "--force", p.wt);
    }
  }

  console.log("Capture");
  const opts = { fresh, seerr };
  fs.rmSync(out, { recursive: true, force: true });
  await install(platform, device, apps[0]);
  await withRetry("before", () =>
    captureScreens(platform, device, path.join(out, "before"), opts),
  );
  const noiseDir = path.join(
    cache,
    "noise",
    platform,
    noiseKey(beforeSha, flowsHash()),
  );
  if (fs.existsSync(noiseDir)) {
    console.log(`  noise: cached for ${shortSha(beforeSha)} and these flows`);
  } else {
    // Written beside its final place and moved in when whole, so a failed run is never mistaken for a cached one.
    const partial = `${noiseDir}.partial`;
    fs.rmSync(partial, { recursive: true, force: true });
    await withRetry("noise", () =>
      captureScreens(platform, device, partial, { fresh: false, seerr }),
    );
    fs.mkdirSync(path.dirname(noiseDir), { recursive: true });
    fs.renameSync(partial, noiseDir);
  }
  fs.cpSync(noiseDir, path.join(out, "noise"), { recursive: true });
  await install(platform, device, apps[1]);
  await withRetry("after", () =>
    captureScreens(platform, device, path.join(out, "after"), opts),
  );

  console.log("Compare");
  const masks = path.join(suite, spec.masks);
  const compare = (
    b: string,
    a: string,
    dest: string,
    noise?: string,
    evidence?: string,
  ) =>
    spawnSync(
      "bun",
      [
        path.join(suite, "compare.ts"),
        "--before",
        b,
        "--after",
        a,
        "--out",
        dest,
        "--masks",
        masks,
        ...(noise ? ["--noise", noise] : []),
        ...(evidence ? ["--evidence", evidence] : []),
      ],
      { stdio: "inherit" },
    );
  const result = compare(
    path.join(out, "before"),
    path.join(out, "after"),
    path.join(out, "final"),
    path.join(out, "noise"),
    path.join(out, "evidence"),
  );
  if (fresh)
    compare(
      path.join(out, "before-boot"),
      path.join(out, "after-boot"),
      path.join(out, "final-boot"),
      undefined,
      path.join(out, "evidence-boot"),
    );
  console.log(
    `\nDone in ${Math.round((Date.now() - t0) / 60000)} min. Composites to attach: ${path.relative(root, path.join(out, "evidence"))}`,
  );
  process.exitCode = result.status ?? 1;
}

function doctor(flags: Record<string, string | true>) {
  const platforms =
    typeof flags.platform === "string" && isPlatform(flags.platform)
      ? [flags.platform]
      : (Object.keys(PLATFORMS) as Platform[]);
  let bad = 0;
  const check = (ok: boolean, label: string, hint = "") => {
    console.log(
      `${ok ? "ok  " : "FAIL"}  ${label}${ok || !hint ? "" : `\n      ${hint}`}`,
    );
    if (!ok) bad++;
  };
  const gib = freeGib();
  check(
    gib >= MIN_FREE_GIB,
    `${gib.toFixed(0)} GiB free`,
    `A run wants ${MIN_FREE_GIB}. Run \`shots.ts clean\`.`,
  );
  for (const name of [
    "MAESTRO_JELLYFIN_URL",
    "MAESTRO_JELLYFIN_USER",
    "MAESTRO_JELLYFIN_PASS",
  ]) {
    check(
      envHas(name),
      `${name} is set`,
      "Copy .env.example to .env.local and fill it in.",
    );
  }
  const maestro = text("maestro", ["--version"]);
  check(
    maestro.ok,
    `Maestro ${maestro.out.split("\n").pop()}`,
    "Install Maestro 2.11 or later.",
  );
  if (platforms.some((p) => PLATFORMS[p].apple)) {
    check(
      text("xcodebuild", ["-version"]).ok,
      "Xcode",
      "Install Xcode and its simulators.",
    );
  }
  if (platforms.some((p) => !PLATFORMS[p].apple)) {
    check(Boolean(process.env.ANDROID_HOME), "ANDROID_HOME is set");
    const devices = adbDevices();
    const physical = devices.filter((d) => !d.serial.startsWith("emulator-"));
    console.log(
      `      adb: ${devices.map((d) => `${d.serial}${d.tv ? " (TV)" : ""}`).join(", ") || "no devices"}${physical.length ? ". Physical devices are never used unless named with --device." : ""}`,
    );
  }
  for (const platform of platforms) {
    if (platform === "ios") {
      check(
        Boolean(
          parseBootedIphone(
            text("xcrun", ["simctl", "list", "devices", "booted"]).out,
          ),
        ),
        "ios: an iPhone simulator is booted",
        "Boot one: xcrun simctl boot <udid>",
      );
    } else if (platform === "android" || platform === "android-tv") {
      check(
        Boolean(pickEmulator(adbDevices(), PLATFORMS[platform].tv)),
        `${platform}: an emulator is running`,
        platform === "android-tv"
          ? "Start the TV AVD with -gpu host: without it every screenshot is blank."
          : "Start an Android emulator.",
      );
    } else {
      check(
        /Apple TV.*\(Booted\)/.test(
          text("xcrun", ["simctl", "list", "devices", "booted"]).out,
        ),
        "apple-tv: an Apple TV simulator is booted",
        "Boot one: xcrun simctl boot <udid>",
      );
      const windows = text("osascript", [
        "-e",
        'tell application "System Events" to tell process "DeviceHub" to get name of every window',
      ]);
      check(
        /Apple TV/.test(windows.out),
        "apple-tv: DeviceHub shows the Apple TV",
        /assistive access/.test(windows.out)
          ? "Allow the terminal in System Settings > Privacy & Security > Accessibility."
          : "Open DeviceHub and click the Apple TV in its sidebar.",
      );
    }
  }
  process.exitCode = bad ? 1 : 0;
}

function clean(flags: Record<string, string | true>) {
  const parent = path.dirname(root);
  for (const name of fs
    .readdirSync(parent)
    .filter((n) => n.startsWith("streamyfin-shots-"))) {
    git("worktree", "remove", "--force", path.join(parent, name));
    console.log(`removed worktree ${name}`);
  }
  git("worktree", "prune");
  if (flags.builds) {
    fs.rmSync(path.join(cache, "builds"), { recursive: true, force: true });
    fs.rmSync(path.join(cache, "noise"), { recursive: true, force: true });
    console.log("removed the build and noise caches");
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  if (command === "run") await runCommand(flags);
  else if (command === "doctor") doctor(flags);
  else if (command === "clean") clean(flags);
  else
    throw new Failure(
      "Usage: shots.ts <doctor|run|clean>, see the header of this file",
    );
}

main().catch((error) => {
  console.error(error instanceof Failure ? error.message : error);
  process.exit(1);
});
