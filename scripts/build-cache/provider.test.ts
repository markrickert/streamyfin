import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expo } from "../../app.json";
import * as proc from "./process";
import {
  calculateFingerprintHash,
  resolveBuildCache,
  uploadBuildCache,
} from "./provider";
import { SENTINEL_SENTRY_DSN } from "./repack";

const simulatorInfo = { platform: "iPhoneSimulator", family: 1 };
const originalEnv = process.env;
const hash = "a".repeat(40);
let root: string;
let nextHash: string;
let bundle: string;
let argsSeen: string[];
let signature: string;
let signingDigest: string;
let repackOutput: string;
const props = (opts = {}) => ({
  platform: "android" as const,
  projectRoot: root,
  runOptions: opts,
});
const product = (p: string) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, "base");
  return p;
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
    ...originalEnv,
    EXPO_TV: "0",
    STREAMYFIN_BUILD_CACHE_DIR: join(root, "cache"),
    GRADLE_USER_HOME: join(root, "gradle"),
    ANDROID_HOME: join(root, "sdk"),
  };
  delete process.env.GITHUB_TOKEN;
  delete process.env.STREAMYFIN_FAKE_CAST_DEVICES;
  delete process.env.STREAMYFIN_BUILD_CACHE;
  mkdirSync(join(root, "android/app/src/main"), { recursive: true });
  mkdirSync(join(root, "sdk/build-tools/37"), { recursive: true });
  writeManifest();
  nextHash = hash;
  bundle = "";
  argsSeen = [];
  signature = "a".repeat(64);
  signingDigest = "";
  jest.spyOn(console, "info").mockImplementation(() => {});

  jest.spyOn(proc, "defaultRun").mockImplementation((cmd, args, opts) => {
    argsSeen.push(cmd);
    let stdout = "";
    if (args.includes("fingerprint:generate"))
      stdout = JSON.stringify({
        sources: [{ id: "expoConfig" }],
        hash: nextHash,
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
    else if (cmd === "codesign" && args[0] === "-dv")
      return { status: 0, stdout: "", stderr: "Signature=adhoc" };
    else if (cmd === "codesign") stdout = "";
    else if (cmd === "node" && args.includes("--source-app")) {
      const out = args[args.indexOf("-o") + 1];
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "main.jsbundle"), SENTINEL_SENTRY_DSN);
    } else if (cmd === "gh") return { status: 1, stdout: "", stderr: "" };
    else if (cmd.endsWith("aapt2"))
      stdout = `package: name='${expo.android.package}'\n${bundle ? "" : "application-debuggable\n"}native-code: 'x86_64'`;
    else if (cmd.endsWith("apksigner"))
      stdout =
        "Signer #1 certificate SHA-256 digest: " +
        (args.at(-1) === repackOutput ? signingDigest : signature);
    else if (cmd === "keytool")
      stdout = require("node:tls").rootCertificates[0];
    else if (cmd === "bun") {
      repackOutput = args[3];
      writeFileSync(repackOutput, bundle);
      expect(opts.env.GITHUB_TOKEN).toBeUndefined();
    } else if (cmd === "unzip") stdout = SENTINEL_SENTRY_DSN;
    else throw new Error(`unexpected command ${cmd}`);
    return { status: 0, stdout, stderr: "" };
  });
});
afterEach(() => {
  process.env = originalEnv;
  jest.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});
async function lookup(p: ReturnType<typeof props>) {
  const fingerprintHash = await calculateFingerprintHash(p);
  return fingerprintHash ? resolveBuildCache({ ...p, fingerprintHash }) : null;
}
it("stores a locally compiled APK even after Expo sets binary and serves the next invocation offline", async () => {
  const opts: { binary?: string } = {};
  const p = props(opts);
  expect(await lookup(p)).toBeNull();
  opts.binary = product(join(root, "android/app/debug.apk"));
  expect(await calculateFingerprintHash(p)).toBe(hash);
  const saved = await uploadBuildCache({
    ...p,
    fingerprintHash: hash,
    buildPath: opts.binary,
  });
  expect(saved).toContain("x86_64");
  argsSeen = [];
  expect(await lookup(props())).toBe(saved);
  expect(argsSeen).not.toContain("gh");
  expect(await lookup(props({ allArch: true }))).toBeNull();
  expect(argsSeen).not.toContain("gh");
});
it.each([
  "disabled",
  "shell fake Cast",
  "Gradle fake Cast",
  "persisted Pods",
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
  if (kind === "persisted Pods")
    writeFileSync(
      product(
        join(root, "ios/Pods/Target Support Files/MpvPlayer/debug.xcconfig"),
      ),
      "SWIFT_ACTIVE_COMPILATION_CONDITIONS = $(inherited) FAKE_CAST_DEVICES",
    );
  const p = {
    ...props(opts),
    platform:
      kind === "persisted Pods" ? ("ios" as const) : ("android" as const),
  };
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
it.each(["changed", "failed first", "changed project"])(
  "skips uploads after a %s lookup fingerprint or form",
  async (kind) => {
    const p = props();
    if (kind === "failed first") nextHash = "";
    expect(await lookup(p)).toBeNull();
    nextHash = kind === "changed" ? "b".repeat(40) : hash;
    if (kind === "changed project") writeManifest(true);
    expect(await calculateFingerprintHash(p)).toBeNull();
    expect(
      await uploadBuildCache({
        ...p,
        fingerprintHash: nextHash,
        buildPath: "local.apk",
      }),
    ).toBeNull();
    expect(console.info).toHaveBeenCalledTimes(1);
  },
);
it("repacks every local release hit from the same immutable base and discards failed signatures", async () => {
  const { X509Certificate } = require("node:crypto");
  const pem = require("node:tls").rootCertificates[0];
  signingDigest = new X509Certificate(pem).fingerprint256
    .replaceAll(":", "")
    .toLowerCase();
  bundle = "first edit";
  const p = props({ variant: "release" });
  expect(await lookup(p)).toBeNull();
  expect(await calculateFingerprintHash(p)).toBe(hash);
  const base = await uploadBuildCache({
    ...p,
    fingerprintHash: hash,
    buildPath: product(join(root, "local.apk")),
  });
  const first = await lookup(props({ variant: "release" }));
  expect(readFileSync(first!, "utf8")).toBe("first edit");
  bundle = "second edit";
  const second = await lookup(props({ variant: "release" }));
  expect(first).not.toBe(second);
  expect(readFileSync(second!, "utf8")).toBe("second edit");
  expect(readFileSync(base!, "utf8")).toBe("base");
  signingDigest = "0".repeat(64);
  expect(await lookup(props({ variant: "release" }))).toBeNull();
  expect(existsSync(repackOutput)).toBe(false);
  expect(existsSync(`${repackOutput}.repack.log`)).toBe(true);
  expect(readdirSync(dirname(dirname(second!))).sort()).toEqual([
    "out",
    "owner.pid",
  ]);
});

it.each([false, true])(
  "checks the app target SDK, product family, signature and cached bundle for tv=%s",
  async (tv) => {
    const sdk = tv ? "appletvos" : "iphoneos";
    process.env.EXPO_TV = tv ? "1" : "0";
    simulatorInfo.platform = tv ? "AppleTVSimulator" : "iPhoneSimulator";
    simulatorInfo.family = tv ? 3 : 1;
    const pbx = product(join(root, "ios/Client.xcodeproj/project.pbxproj"));
    writeFileSync(
      pbx,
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
  D /* Release */ = {isa = XCBuildConfiguration; buildSettings = { SDKROOT = ${sdk}; }; name = Release; };
/* End XCBuildConfiguration section */
/* Begin XCConfigurationList section */
  C /* Config */ = {isa = XCConfigurationList; buildConfigurations = (D /* Release */,); };
/* End XCConfigurationList section */
 };
 rootObject = A /* Project */;
}
`,
    );
    const p = {
      projectRoot: root,
      platform: "ios" as const,
      runOptions: { configuration: "Release" as const },
    };
    expect(
      await calculateFingerprintHash({
        ...p,
        runOptions: { ...p.runOptions, scheme: "Other" },
      }),
    ).toBeNull();
    expect(await calculateFingerprintHash(p)).toBe(hash);
    expect(await resolveBuildCache({ ...p, fingerprintHash: hash })).toBeNull();
    expect(await calculateFingerprintHash(p)).toBe(hash);
    const app = join(root, "Client.app");
    product(join(app, "client"));
    symlinkSync("client", join(app, "link"));
    expect(
      await uploadBuildCache({ ...p, fingerprintHash: hash, buildPath: app }),
    ).toBeNull();
    rmSync(join(app, "link"));
    const base = await uploadBuildCache({
      ...p,
      fingerprintHash: hash,
      buildPath: app,
    });
    expect(base).toContain(".app");
    const next = { ...p, runOptions: { ...p.runOptions } };
    expect(await calculateFingerprintHash(next)).toBe(hash);
    const output = await resolveBuildCache({ ...next, fingerprintHash: hash });
    expect(output).toContain("repack-");
    expect(argsSeen).toContain("codesign");
    if (tv) simulatorInfo.family = 1;
    else simulatorInfo.platform = "iPhoneOS";
    const wrong = { ...p, runOptions: { ...p.runOptions } };
    expect(await calculateFingerprintHash(wrong)).toBe(hash);
    expect(
      await resolveBuildCache({ ...wrong, fingerprintHash: hash }),
    ).toBeNull();
  },
);
