import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os, { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import JSZip from "jszip";
import { expo } from "../../app.json";
import * as proc from "./process";
import {
  calculateFingerprintHash,
  resolveBuildCache,
  uploadBuildCache,
} from "./provider";
import { artifactName, variantById } from "./variants";

const simulatorInfo = { platform: "iPhoneSimulator", family: 1 };
const originalEnv = process.env;
const originalCwd = process.cwd();
const hash = "a".repeat(40);
let root: string;
let argsSeen: string[];
let signature: string;
let signerLabel: string;
const props = (opts = {}) => ({
  platform: "android" as const,
  projectRoot: root,
  runOptions: opts,
});
const product = (p: string, contents = "base") => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, contents);
};
const category = "android.intent.category.";
const writeManifest = (tv = false) =>
  writeFileSync(
    join(root, "android/app/src/main/AndroidManifest.xml"),
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application><activity android:name=".MainActivity"><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="${category}${tv ? "LEANBACK_LAUNCHER" : "LAUNCHER"}"/></intent-filter></activity></application></manifest>`,
  );
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "provider-test-"));
  symlinkSync(
    join(proc.repoRoot(), "node_modules"),
    join(root, "node_modules"),
  );
  process.env = {
    NODE_ENV: "test",
    EXPO_TV: "0",
    STREAMYFIN_BUILD_CACHE_DIR: join(root, "cache"),
    GRADLE_USER_HOME: join(root, "gradle"),
    ANDROID_HOME: join(root, "sdk"),
  };
  mkdirSync(join(root, "android/app/src/main"), { recursive: true });
  mkdirSync(join(root, "sdk/build-tools/37"), { recursive: true });
  writeManifest();
  argsSeen = [];
  signature = "a".repeat(64);
  signerLabel = "Signer #1";
  jest.spyOn(console, "info").mockImplementation(() => {});

  jest.spyOn(proc, "defaultRun").mockImplementation((cmd, args, opts) => {
    argsSeen.push(cmd);
    let stdout = "";
    if (args.includes("fingerprint:generate"))
      stdout = JSON.stringify({
        sources: [{ id: "expoConfig" }],
        hash,
      });
    else if (args.includes("devices"))
      stdout = "emulator-5554 device model:Phone";
    else if (args.includes("getprop")) stdout = "x86_64,armeabi-v7a";
    else if (cmd === "plutil")
      stdout = JSON.stringify({
        CFBundleIdentifier: expo.ios.bundleIdentifier,
        CFBundleExecutable: "client",
        UIDeviceFamily: [simulatorInfo.family],
        CFBundleSupportedPlatforms: [simulatorInfo.platform],
      });
    else if (cmd === "lipo")
      stdout = require("node:os").machine().replace("aarch64", "arm64");
    else if (cmd === "git") {
      expect(args).toEqual(["remote", "-v"]);
      expect(opts.cwd).toBe(root);
      expect(opts.timeout).toBeGreaterThan(0);
    } else if (cmd === "gh") return { status: 1, stdout: "", stderr: "" };
    else if (cmd.endsWith("aapt2"))
      stdout = `package: name='${expo.android.package}'\napplication-debuggable\nnative-code: 'x86_64'`;
    else if (cmd.endsWith("apksigner"))
      stdout = `${signerLabel} certificate SHA-256 digest: ${signature}`;
    else throw new Error(`unexpected command ${cmd}`);
    return { status: 0, stdout, stderr: "" };
  });
});
afterEach(() => {
  process.chdir(originalCwd);
  process.env = originalEnv;
  jest.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});
async function lookup(p: Parameters<typeof calculateFingerprintHash>[0]) {
  const fingerprintHash = await calculateFingerprintHash(p);
  return fingerprintHash ? resolveBuildCache({ ...p, fingerprintHash }) : null;
}
const output = () => jest.mocked(console.info).mock.calls.map(([line]) => line);
const lookupLines = () => [
  "[build cache] variant android-phone-debug-device-debugkey (target Android device, mode debug, form phone)",
  "[build cache] calculating fingerprint",
  expect.stringMatching(/^\[build cache\] fingerprint aaaaaaaaaaaa in \d+ ms$/),
  "[build cache] checking device ABI",
  "[build cache] required ABI: x86_64",
  "[build cache] candidate repositories: streamyfin/streamyfin",
  `[build cache] checking disk cache ${join(root, "cache")}`,
];
it("reports a disk hit through the final Expo decision", async () => {
  const apk = seedCiProduct("android-phone-debug-device-debugkey");
  expect(await lookup(props())).toBe(apk);
  expect(output()).toEqual([
    ...lookupLines(),
    "[build cache] inspection passed (ABI x86_64)",
    "[build cache] disk cache hit from streamyfin/streamyfin",
    "[build cache] pruning disk cache",
    "[build cache] pruned 0 entries (0 B freed, 0 skipped)",
    "[build cache] debug bundle: loads from Metro",
    `[build cache] using cached build ${apk}`,
  ]);
});

it("checks only the Android device Expo selected from the device prompt", async () => {
  const run = jest.mocked(proc.defaultRun).getMockImplementation()!;
  jest.mocked(proc.defaultRun).mockImplementation((command, args, options) => {
    if (args.includes("devices")) {
      return {
        status: 0,
        stdout:
          "emulator-5554 device model:Phone\nemulator-5556 device model:TV",
        stderr: "",
      };
    }
    if (args.includes("getprop") && args.includes("emulator-5556")) {
      return { status: 0, stdout: "x86", stderr: "" };
    }
    return run(command, args, options);
  });
  const apk = seedCiProduct("android-phone-debug-device-debugkey");

  expect(await lookup(props({ device: true }))).toBeNull();
  expect(
    await lookup(props({ device: true, androidDeviceSerial: "emulator-5554" })),
  ).toBe(apk);
});

it("accepts the signer line that build-tools 37 prints", async () => {
  signerLabel = "V2 Signer:";
  const apk = seedCiProduct("android-phone-debug-device-debugkey");
  expect(await lookup(props())).toBe(apk);
});

it("reports a GitHub hit from candidate selection through download and extraction", async () => {
  const zip = await new JSZip()
    .file("app.apk", "base")
    .generateAsync({ type: "uint8array" });
  const name = `streamyfin-cache-android-phone-debug-device-debugkey-r1-fp-${hash}`;
  const candidate = {
    id: 7,
    name,
    created_at: "2026-11-20",
    expired: false,
    size_in_bytes: zip.length,
    workflow_run: {
      id: 42,
      repository_id: 1,
      head_repository_id: 1,
      head_branch: "feat/build",
    },
  };
  process.env.GITHUB_TOKEN = "sample-credential";
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(zip.slice(0, 20));
      controller.enqueue(zip.slice(20, 21));
      controller.enqueue(zip.slice(21));
      controller.close();
    },
  });
  jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ id: 1 }))
    .mockResolvedValueOnce(
      Response.json({
        total_count: 4,
        artifacts: [
          { ...candidate, id: 8, expired: true },
          {
            ...candidate,
            id: 9,
            workflow_run: { ...candidate.workflow_run, head_repository_id: 2 },
          },
          { ...candidate, id: 10, created_at: "2026-11-01" },
          candidate,
        ],
      }),
    )
    .mockResolvedValueOnce(new Response(body));
  const apk = await lookup(props());
  expect(apk).toEqual(expect.stringContaining("Streamyfin.apk"));
  expect(output()).toEqual([
    ...lookupLines(),
    "[build cache] disk cache miss",
    "[build cache] checking GitHub streamyfin/streamyfin (token source: GITHUB_TOKEN env)",
    "[build cache] searching GitHub for matching artifacts",
    "[build cache] rejected artifact 8: expired",
    "[build cache] rejected artifact 9: wrong repository",
    `[build cache] picked ${name} (run 42, created 2026-11-20, ${zip.length} B)`,
    "[build cache] downloading artifact 7",
    `[build cache] downloaded 20 B of ${zip.length} B (${Math.floor(2000 / zip.length)}%)`,
    expect.stringMatching(
      /^\[build cache\] downloaded (\d+ B) of \1 \(100%\) in \d+ ms \(\d+ (?:B|KB)\/s\)$/,
    ),
    "[build cache] extracting APK",
    "[build cache] extracted Streamyfin.apk, inspecting product",
    "[build cache] inspection passed (ABI x86_64)",
    "[build cache] GitHub cache hit from streamyfin/streamyfin",
    "[build cache] pruning disk cache",
    "[build cache] pruned 0 entries (0 B freed, 0 skipped)",
    "[build cache] debug bundle: loads from Metro",
    `[build cache] using cached build ${apk}`,
  ]);
});

it("explains a 403 with a token that cannot read the repository", async () => {
  const secret = "sample-credential";
  process.env.GITHUB_TOKEN = secret;
  const reset = new Date(1800000000000).toLocaleString();
  jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json(
      { message: `Resource not accessible: ${secret}` },
      {
        status: 403,
        headers: {
          "x-ratelimit-remaining": "37",
          "x-ratelimit-reset": "1800000000",
        },
      },
    ),
  );
  expect(await lookup(props())).toBeNull();
  expect(output()).toEqual(
    expect.arrayContaining([
      "[build cache] GitHub 403 /repos/streamyfin/streamyfin: Resource not accessible: [redacted]",
      `[build cache] token source: GITHUB_TOKEN env, x-ratelimit-remaining: 37, x-ratelimit-reset: ${reset}`,
      "[build cache] building locally: streamyfin/streamyfin: Token cannot read streamyfin/streamyfin. Check fine-grained token repository access or SSO.",
    ]),
  );
  expect(output().join("\n")).not.toContain(secret);
});

it("explains a missing credential before sending any request", async () => {
  const http = jest.spyOn(globalThis, "fetch");
  expect(await lookup(props())).toBeNull();
  expect(http).not.toHaveBeenCalled();
  expect(output().at(-1)).toBe(
    "[build cache] building locally: No GitHub token (token source: none). Run gh auth login or set GITHUB_TOKEN.",
  );
});

it.each(["ios", "android"] as const)(
  "never publishes a local %s build after a cache miss",
  async (platform) => {
    const options = {
      configuration: "Debug" as const,
      binary: undefined as string | undefined,
    };
    if (platform === "ios") appleProject(false);
    const p = { platform, projectRoot: root, runOptions: options };
    expect(await lookup(p)).toBeNull();
    const buildPath =
      platform === "ios" ? join(root, "local.app") : join(root, "local.apk");
    product(platform === "ios" ? join(buildPath, "client") : buildPath);
    if (platform === "android") options.binary = buildPath;
    const uploadHash = await calculateFingerprintHash(p);
    expect(
      await uploadBuildCache({
        ...p,
        buildPath,
        fingerprintHash: uploadHash ?? hash,
      }),
    ).toBeNull();
    expect(readdirSync(process.env.STREAMYFIN_BUILD_CACHE_DIR!)).toEqual([]);
    expect(uploadHash).toBeNull();
    expect(
      await lookup({ ...p, runOptions: { configuration: "Debug" } }),
    ).toBeNull();
  },
);
it.each([
  "disabled",
  "shell fake Cast",
  "Gradle fake Cast",
  "phone/TV mismatch",
  "unsupported variant",
  "rebundle",
])("bypasses lookup and storage for %s", async (kind) => {
  const opts = {
    variant: kind === "unsupported variant" ? "custom" : undefined,
    rebundle: kind === "rebundle",
  };
  if (kind === "disabled") process.env.STREAMYFIN_BUILD_CACHE = "0";
  if (kind === "shell fake Cast")
    process.env.STREAMYFIN_FAKE_CAST_DEVICES = "1";
  if (kind === "Gradle fake Cast")
    writeFileSync(
      join(root, "android/gradle.properties"),
      "streamyfinFakeCastDevices=1\n",
    );
  if (kind === "phone/TV mismatch") writeManifest(true);
  const p = props(opts);
  expect(await calculateFingerprintHash(p)).toBeNull();
  expect(await calculateFingerprintHash(p)).toBeNull();
  expect(
    await uploadBuildCache({
      ...p,
      buildPath: "ignored.apk",
      fingerprintHash: hash,
    }),
  ).toBeNull();
  expect(argsSeen).toEqual([]);
  expect(console.info).toHaveBeenCalledTimes(1);
  if (kind === "phone/TV mismatch")
    expect(console.info).toHaveBeenCalledWith(
      expect.stringContaining("bun run prebuild"),
    );
});
it("bypasses an Apple project whose persisted Pods enable fake Cast", async () => {
  appleProject(false);
  seedCiProduct("ios-phone-debug-simulator-unsigned");
  const p = {
    projectRoot: root,
    platform: "ios" as const,
    runOptions: { configuration: "Debug" as const },
  };
  const xcconfig = join(
    root,
    "ios/Pods/Target Support Files/MpvPlayer/debug.xcconfig",
  );
  product(
    xcconfig,
    "SWIFT_ACTIVE_COMPILATION_CONDITIONS = $(inherited) FAKE_CAST_DEVICES",
  );
  expect(await calculateFingerprintHash(p)).toBeNull();
  expect(console.info).toHaveBeenCalledWith(
    expect.stringContaining("Pods fake Cast devices enabled"),
  );
  rmSync(xcconfig);
  expect(
    await calculateFingerprintHash({ ...p, runOptions: { ...p.runOptions } }),
  ).toBe(hash);
});
it("follows Gradle project-property precedence for fake Cast", async () => {
  const project = join(root, "android/gradle.properties");
  writeFileSync(project, "streamyfinFakeCastDevices=true");
  process.env.ORG_GRADLE_PROJECT_streamyfinFakeCastDevices = "false";
  expect(await calculateFingerprintHash(props())).toBe(hash);
  writeFileSync(project, "streamyfinFakeCastDevices=false");
  process.env.ORG_GRADLE_PROJECT_streamyfinFakeCastDevices = "Y";
  expect(await calculateFingerprintHash(props())).toBeNull();
  process.env.GRADLE_OPTS =
    '"-Dorg.gradle.project.streamyfinFakeCastDevices=false"';
  expect(await calculateFingerprintHash(props())).toBe(hash);
});
it("does not let a subproject system property mask the fake Cast environment setting", async () => {
  product(
    join(root, "modules/mpv-player/android/gradle.properties"),
    "systemProp.org.gradle.project.streamyfinFakeCastDevices=false\n",
  );
  process.env.ORG_GRADLE_PROJECT_streamyfinFakeCastDevices = "true";
  expect(await calculateFingerprintHash(props())).toBeNull();
  expect(argsSeen).toEqual([]);
});
it.each(["tru\\e", "1\\"])(
  "bypasses an escaped Gradle fake Cast value %j",
  async (value) => {
    writeFileSync(
      join(root, "android/gradle.properties"),
      `streamyfinFakeCastDevices=${value}\n`,
    );
    expect(await calculateFingerprintHash(props())).toBeNull();
    expect(argsSeen).toEqual([]);
  },
);
it("does not continue a Gradle comment onto the property after it", async () => {
  writeFileSync(
    join(root, "android/gradle.properties"),
    "# a comment that ends with a backslash \\\nstreamyfinFakeCastDevices=true\n",
  );
  expect(await calculateFingerprintHash(props())).toBeNull();
  expect(argsSeen).toEqual([]);
});
it.each(["unrelated=literal\\\\", "unrelated=\\\n  literal\\\\"])(
  "detects Gradle fake Cast after a property ending in escaped backslashes %j",
  async (property) => {
    writeFileSync(
      join(root, "android/gradle.properties"),
      `${property}\nstreamyfinFakeCastDevices=true\n`,
    );
    expect(await calculateFingerprintHash(props())).toBeNull();
    expect(argsSeen).toEqual([]);
  },
);
it("detects a Gradle fake Cast key split across continued lines", async () => {
  writeFileSync(
    join(root, "android/gradle.properties"),
    "streamyfinFake\\\n  CastDevi\\\n  ces=true\n",
  );
  expect(await calculateFingerprintHash(props())).toBeNull();
  expect(argsSeen).toEqual([]);
});
it("bypasses an escaped Gradle fake Cast key", async () => {
  writeFileSync(
    join(root, "android/gradle.properties"),
    "streamyfinFakeCastDevice\\s=true\n",
  );
  expect(await calculateFingerprintHash(props())).toBeNull();
  expect(argsSeen).toEqual([]);
});
it("bypasses Android lookup for --no-build-cache", async () => {
  expect(
    await calculateFingerprintHash(props({ buildCache: false })),
  ).toBeNull();
  expect(argsSeen).toEqual([]);
});
it.each([" true ", "\tY"])(
  "bypasses a padded Gradle fake Cast value %j",
  async (value) => {
    process.env.ORG_GRADLE_PROJECT_streamyfinFakeCastDevices = value;
    expect(await calculateFingerprintHash(props())).toBeNull();
    expect(argsSeen).toEqual([]);
  },
);
it("serves a cached CI APK offline and bypasses it for --all-arch", async () => {
  const apk = seedCiProduct("android-phone-debug-device-debugkey");
  expect(await lookup(props())).toBe(apk);
  expect(await lookup(props({ allArch: true }))).toBeNull();
  expect(argsSeen).not.toContain("gh");
});
it.each(["ios", "android"] as const)(
  "never reuses a CI build for a %s Release run",
  async (platform) => {
    if (platform === "ios") appleProject(false);
    const p = {
      platform,
      projectRoot: root,
      runOptions:
        platform === "ios"
          ? { configuration: "Release" as const }
          : { variant: "release" },
    };
    expect(await lookup(p)).toBeNull();
    expect(output().at(-1)).toContain("Release builds embed their JS bundle");
    expect(argsSeen).not.toContain("gh");
  },
);

function seedCiProduct(
  variantId: string,
  cacheDir = process.env.STREAMYFIN_BUILD_CACHE_DIR!,
) {
  const variant = variantById(variantId)!;
  const entry = join(
    cacheDir,
    `streamyfin_streamyfin--${artifactName(variant, hash)}`,
  );
  const path = join(entry, `Streamyfin.${variant.kind}`);
  product(variant.kind === "app" ? join(path, "client") : path);
  writeFileSync(join(entry, ".streamyfin-cache-entry"), "");
  return path;
}
function appleProject(tv: boolean) {
  jest.spyOn(os, "machine").mockReturnValue("arm64");
  const sdk = tv ? "appletvos" : "iphoneos";
  process.env.EXPO_TV = tv ? "1" : "0";
  simulatorInfo.platform = tv ? "AppleTVSimulator" : "iPhoneSimulator";
  simulatorInfo.family = tv ? 3 : 1;
  product(
    join(root, "ios/Client.xcodeproj/project.pbxproj"),
    `// !$*UTF8*$!
{
 archiveVersion = 1;
 objects = {
/* Begin PBXNativeTarget section */
  B /* Client */ = {isa = PBXNativeTarget; name = Client; productType = "com.apple.product-type.application"; buildConfigurationList = C /* Config */; };
/* End PBXNativeTarget section */
/* Begin PBXProject section */
  A /* Project */ = {isa = PBXProject; targets = (B /* Client */,); };
/* End PBXProject section */
/* Begin XCBuildConfiguration section */
  D /* Debug */ = {isa = XCBuildConfiguration; buildSettings = { SDKROOT = ${sdk}; }; name = Debug; };
/* End XCBuildConfiguration section */
/* Begin XCConfigurationList section */
  C /* Config */ = {isa = XCConfigurationList; buildConfigurations = (D /* Debug */,); };
/* End XCConfigurationList section */
 };
 rootObject = A /* Project */;
}
`,
  );
}

it.each([undefined, true, false])(
  "honors the Apple simulator buildCache flag %s on a seeded hit",
  async (buildCache) => {
    appleProject(false);
    const seeded = seedCiProduct("ios-phone-debug-simulator-unsigned");
    const p = {
      projectRoot: root,
      platform: "ios" as const,
      runOptions: { configuration: "Debug" as const, buildCache },
    };
    const result = await lookup(p);
    if (buildCache === false) expect(result).toBeNull();
    else expect(result).toBe(seeded);
  },
);

it.each([false, true])(
  "checks the app target SDK and product family for tv=%s",
  async (tv) => {
    appleProject(tv);
    const p = {
      projectRoot: root,
      platform: "ios" as const,
      runOptions: { configuration: "Debug" as const },
    };
    expect(
      await calculateFingerprintHash({
        ...p,
        runOptions: { ...p.runOptions, scheme: "Other" },
      }),
    ).toBeNull();
    const variant = tv
      ? "ios-tv-debug-simulator-unsigned"
      : "ios-phone-debug-simulator-unsigned";
    const app = seedCiProduct(variant);
    const next = { ...p, runOptions: { ...p.runOptions } };
    expect(await calculateFingerprintHash(next)).toBe(hash);
    const output = await resolveBuildCache({ ...next, fingerprintHash: hash });
    expect(output).toBe(app);
    if (tv) simulatorInfo.family = 1;
    else simulatorInfo.platform = "iPhoneOS";
    const wrong = { ...p, runOptions: { ...p.runOptions } };
    expect(await calculateFingerprintHash(wrong)).toBe(hash);
    expect(
      await resolveBuildCache({ ...wrong, fingerprintHash: hash }),
    ).toBeNull();
  },
);
