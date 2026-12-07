import { randomUUID, X509Certificate } from "node:crypto";
import {
  globSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, machine } from "node:os";
import { basename, join } from "node:path";
import type {
  CalculateFingerprintHashProps,
  ResolveBuildCacheProps,
  UploadBuildCacheProps,
} from "expo/config";
import { AndroidConfig, IOSConfig } from "expo/config-plugins";
import { expo } from "../../app.json";
import { CACHE_ENTRY_MARKER } from "../../constants/BuildCache";
import { deviceAbis } from "./android-abi";
import { validateTree } from "./archive";
import { fetchVariant, InspectionUnavailable, resolveCacheDir } from "./fetch";
import { hashFor } from "./fingerprint";
import { childEnvironment, defaultRun, errorMessage } from "./process";
import { repackVariant, resolveLatestBuildToolsDir } from "./repack";
import { cacheLogger, formatDuration, type Report } from "./report";
import { VARIANTS, type Variant } from "./variants";

class Ineligible extends Error {}

type Props = CalculateFingerprintHashProps;
type Options = Props["runOptions"] & {
  scheme?: string | boolean;
  configuration?: string;
  variant?: string;
  rebundle?: boolean;
  allArch?: boolean;
  appId?: string;
};
const fingerprintedRuns = new WeakSet<Props["runOptions"]>();

function command(cmd: string, args: string[], cwd: string) {
  const r = defaultRun(cmd, args, { cwd, env: childEnvironment(process.env) });
  if (r.status === null) throw new InspectionUnavailable(`Cannot run ${cmd}`);
  if (r.status !== 0) throw new Error(`${cmd} could not inspect the build`);
  return r.stdout.trim();
}
function readOptional(path: string) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw e;
  }
}

function gradleProperty(
  root: string,
  projectDir: string,
  key: string,
): string | undefined {
  const env = process.env;
  const systemKey = `org.gradle.project.${key}`;
  const properties = new Map<string, string>();
  // Gradle merges the installation and root defaults, the subproject, then
  // user-home properties. Environment and JVM project properties override them.
  for (const dir of [
    env.GRADLE_HOME,
    join(root, "android"),
    join(root, projectDir),
    env.GRADLE_USER_HOME || join(homedir(), ".gradle"),
  ]) {
    if (!dir) continue;
    const text = readOptional(join(dir, "gradle.properties"))
      .replace(/\\\r?\n[ \t]*/g, "")
      .replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      );
    for (const line of text.split(/\r?\n/)) {
      const pair = line.trim().match(/^([^#!\s:=]+)(?:\s*[=:]\s*|\s+)(.*)$/);
      if (pair) properties.set(pair[1], pair[2].trim());
    }
  }
  let value =
    properties.get(`systemProp.${systemKey}`) ??
    env[`ORG_GRADLE_PROJECT_${key}`] ??
    properties.get(key);
  const jvmOptions = [
    properties.get("org.gradle.jvmargs"),
    env.JAVA_OPTS,
    env.GRADLE_OPTS,
    env.JDK_JAVA_OPTIONS,
    env.JAVA_TOOL_OPTIONS,
    env._JAVA_OPTIONS,
  ].join(" ");
  // Boolean flags accept bare or quoted values. Whitespace inside the quotes
  // is outside the input format these flags use.
  for (const match of jvmOptions.matchAll(/-D([^=\s]+)=["']?([^\s"']+)/g)) {
    if (match[1] === systemKey) value = match[2];
  }
  return value;
}

async function eligible({ platform, runOptions, projectRoot }: Props) {
  const opts = runOptions as Options;
  if (process.env.STREAMYFIN_BUILD_CACHE === "0")
    throw new Ineligible(
      "disabled by STREAMYFIN_BUILD_CACHE. Unset it to enable reuse.",
    );
  if (opts.buildCache === false)
    throw new Ineligible(
      "disabled by --no-build-cache. Omit the flag to enable reuse.",
    );
  if (platform === "android" && opts.allArch)
    throw new Ineligible(
      "--all-arch requires a local build. Omit the flag to reuse a compatible APK.",
    );
  const form = process.env.EXPO_TV === "1" ? "tv" : "phone";
  const mode =
    platform === "ios"
      ? (opts.configuration ?? "Debug")
      : (opts.variant ?? "debug");
  const config = mode.toLowerCase();
  if (
    (platform === "ios" && !["Debug", "Release"].includes(mode)) ||
    !["debug", "release"].includes(config) ||
    opts.rebundle ||
    (opts.appId && opts.appId !== expo.android.package)
  )
    throw new Ineligible(
      "unsupported build options. Use Debug or Release with the default app ID and no rebundle flag.",
    );
  const variant = VARIANTS.find(
    (v) => v.os === platform && v.form === form && v.config === config,
  );
  if (!variant)
    throw new Ineligible(
      "unsupported build variant. Choose a supported phone or TV variant.",
    );
  const mismatch = new Ineligible(
    "generated project mismatch, run bun run prebuild" +
      (form === "tv" ? ":tv" : ""),
  );
  if (process.env.STREAMYFIN_FAKE_CAST_DEVICES === "1")
    throw new Ineligible(
      "fake Cast devices enabled. Unset STREAMYFIN_FAKE_CAST_DEVICES to reuse CI builds.",
    );
  if (platform === "android") {
    // Gradle drops a backslash before a character that is no escape, so
    // `tru\e` reads as `true`. Any backslash fails closed.
    const fakeCast =
      gradleProperty(
        projectRoot,
        "modules/mpv-player/android",
        "streamyfinFakeCastDevices",
      )?.trim() ?? "";
    if (fakeCast.includes("\\") || /^(?:true|y|1)$/i.test(fakeCast))
      throw new Ineligible(
        "Gradle fake Cast devices enabled. Disable streamyfinFakeCastDevices to reuse CI builds.",
      );
    const manifest = await AndroidConfig.Manifest.readAndroidManifestAsync(
      join(projectRoot, "android/app/src/main/AndroidManifest.xml"),
    );
    const filters =
      AndroidConfig.Manifest.getMainActivityOrThrow(manifest)["intent-filter"];
    const launchers = filters
      ?.filter((f) =>
        f.action?.some(
          (a) => a.$["android:name"] === "android.intent.action.MAIN",
        ),
      )
      .flatMap((f) => f.category?.map((c) => c.$["android:name"]) ?? []);
    if (
      !launchers?.some(
        (c) =>
          c === "android.intent.category.LAUNCHER" ||
          c === "android.intent.category.LEANBACK_LAUNCHER",
      ) ||
      launchers.includes("android.intent.category.LEANBACK_LAUNCHER") !==
        (form === "tv")
    )
      throw mismatch;
  } else {
    for (const path of globSync(
      [
        "ios/Pods/Target Support Files/MpvPlayer/*.xcconfig",
        "ios/Pods/Pods.xcodeproj/project.pbxproj",
      ],
      { cwd: projectRoot },
    )) {
      if (
        /SWIFT_ACTIVE_COMPILATION_CONDITIONS[^;\n]*\bFAKE_CAST_DEVICES\b/.test(
          readFileSync(join(projectRoot, path), "utf8"),
        )
      )
        throw new Ineligible(
          "Pods fake Cast devices enabled. Regenerate Pods without FAKE_CAST_DEVICES to reuse CI builds.",
        );
    }
    const utils = IOSConfig.XcodeUtils;
    const project = utils.getPbxproj(projectRoot);
    const target = project.getTarget(
      "com.apple.product-type.application",
    )?.target;
    if (!target) throw mismatch;
    if (opts.scheme && opts.scheme !== String(target.name).replaceAll('"', ""))
      throw new Ineligible(
        "custom Apple scheme. Use the generated application scheme to reuse CI builds.",
      );
    const sdk = (configurationListId: string) =>
      utils.getBuildConfigurationForListIdAndName(project, {
        configurationListId,
        buildConfiguration: mode,
      })[1].buildSettings.SDKROOT;
    const actual =
      sdk(target.buildConfigurationList) ??
      sdk(project.getFirstProject().firstProject.buildConfigurationList);
    if (actual !== (form === "tv" ? "appletvos" : "iphoneos")) throw mismatch;
  }
  return variant;
}

function inspectProduct(path: string, v: Variant, root: string) {
  const tv = v.form === "tv";
  if (v.os === "ios") {
    const info = JSON.parse(
      command(
        "plutil",
        ["-convert", "json", "-o", "-", join(path, "Info.plist")],
        root,
      ),
    );
    if (
      info.CFBundleIdentifier !== expo.ios.bundleIdentifier ||
      !info.CFBundleSupportedPlatforms?.includes(
        tv ? "AppleTVSimulator" : "iPhoneSimulator",
      ) ||
      !info.UIDeviceFamily?.includes(tv ? 3 : 1) ||
      !info.CFBundleExecutable ||
      basename(info.CFBundleExecutable) !== info.CFBundleExecutable
    )
      throw new Error("Simulator product mismatch");
    return command(
      "lipo",
      ["-archs", join(path, info.CFBundleExecutable)],
      root,
    ).split(/\s+/);
  }
  const tools = resolveLatestBuildToolsDir(process.env);
  if (!tools.ok) throw new InspectionUnavailable(tools.reason);
  const badging = command(
    join(tools.dir, "aapt2"),
    ["dump", "badging", path],
    root,
  );
  if (
    badging.match(/^package: name='([^']+)'/m)?.[1] !== expo.android.package ||
    /^leanback-launchable-activity:/m.test(badging) !== tv ||
    /^application-debuggable\s*$/m.test(badging) !== (v.config === "debug")
  )
    throw new Error("Android product mismatch");
  const certs = command(
    join(tools.dir, "apksigner"),
    ["verify", "--print-certs", path],
    root,
  );
  if (!/Signer #1 certificate SHA-256 digest: [a-f0-9]{64}/i.test(certs))
    throw new Error("Invalid APK signature");
  return Array.from(
    (badging.match(/^native-code:(.*)$/m)?.[1] ?? "").matchAll(/'([^']+)'/g),
    (m) => m[1],
  );
}

function selection(props: Props, v: Variant) {
  const opts = props.runOptions as Options;
  const required =
    v.os === "ios"
      ? [machine().replace("aarch64", "arm64")]
      : deviceAbis(opts.device, process.env);
  if (v.os === "ios" && !required.includes("arm64"))
    throw new Error(
      `CI simulator builds require arm64 (host: ${required.join(", ")}).`,
    );
  return {
    projectRoot: props.projectRoot,
    cacheDir: resolveCacheDir(),
    required,
    inspect: (path: string) => inspectProduct(path, v, props.projectRoot),
  };
}

function miss(report: Report, error: unknown, hint = "") {
  report(
    `building locally: ${errorMessage(error)} ${error instanceof Ineligible ? "" : hint}`,
  );
  return null;
}

export async function calculateFingerprintHash(props: Props) {
  // Expo asks again after compiling. Only the lookup needs a fingerprint.
  if (fingerprintedRuns.has(props.runOptions)) return null;
  fingerprintedRuns.add(props.runOptions);
  const report = cacheLogger();
  let hint = "Check the generated project and run options.";
  try {
    const v = await eligible(props);
    report(
      `variant ${v.id} (target ${v.os === "ios" ? "Apple simulator" : "Android device"}, mode ${v.config}, form ${v.form})`,
    );
    hint = "Check the Expo config and retry fingerprint generation.";
    report("calculating fingerprint");
    const started = Date.now();
    const hash = hashFor(v, { projectRoot: props.projectRoot });
    report(
      `fingerprint ${hash.slice(0, 12)} in ${formatDuration(Date.now() - started)}`,
    );
    return hash;
  } catch (e) {
    return miss(report, e, hint);
  }
}

const appleSigning = (app: string, root: string) => {
  const result = defaultRun("codesign", ["-dv", "--verbose=4", app], {
    cwd: root,
    env: childEnvironment(process.env),
  });
  if (result.status !== 0 && result.stderr.includes("not signed at all"))
    return "unsigned";
  if (result.status !== 0 || !result.stderr.includes("Signature=adhoc"))
    throw new Error("Unsupported simulator signing identity");
  command("codesign", ["--verify", "--deep", app], root);
  return "adhoc";
};

async function releaseOutput(
  base: string,
  v: Variant,
  root: string,
  deps: ReturnType<typeof selection>,
  report: Report,
) {
  const dir = join(deps.cacheDir, `repack-${randomUUID()}`);
  mkdirSync(dir);
  const work = join(dir, "work");
  const outputPath = join(dir, "out", basename(base));
  try {
    writeFileSync(join(dir, "owner.pid"), String(process.pid));
    writeFileSync(join(dir, CACHE_ENTRY_MARKER), "");
    const signing = v.os === "ios" ? appleSigning(base, root) : undefined;
    const r = await repackVariant({
      sourcePath: base,
      outputPath,
      variant: v,
      projectRoot: root,
      workingDirectory: work,
    });
    if (r.path === null) throw new Error(r.reason);
    if (v.os === "ios") {
      validateTree(outputPath, false);
      if (signing === "adhoc")
        command(
          "codesign",
          ["--force", "--deep", "--sign", "-", outputPath],
          root,
        );
      if (appleSigning(outputPath, root) !== signing)
        throw new Error("Simulator signing changed");
    } else {
      const tools = resolveLatestBuildToolsDir(process.env);
      if (!tools.ok) throw new InspectionUnavailable(tools.reason);
      const pem = command(
        "keytool",
        [
          "-exportcert",
          "-rfc",
          "-keystore",
          require.resolve("@expo/repack-app/dist/debug.keystore"),
          "-storepass",
          "android",
          "-alias",
          "androiddebugkey",
        ],
        root,
      );
      const digest = new X509Certificate(pem).fingerprint256
        .replaceAll(":", "")
        .toLowerCase();
      const signer = command(
        join(tools.dir, "apksigner"),
        ["verify", "--print-certs", outputPath],
        root,
      );
      if (
        !signer
          .toLowerCase()
          .includes(`signer #1 certificate sha-256 digest: ${digest}`)
      )
        throw new Error("Repacked APK signer mismatch");
    }
    const slices = deps.inspect(outputPath);
    if (!deps.required.every((s) => slices.includes(s)))
      throw new Error(
        `Repacked product ABI ${slices.join(", ")} does not cover ${deps.required.join(", ")}.`,
      );
    report(
      `repacked product verified (embedded bundle, ABI ${slices.join(", ")})`,
    );
    return outputPath;
  } catch (e) {
    rmSync(outputPath, { recursive: true, force: true });
    throw e;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export async function resolveBuildCache(props: ResolveBuildCacheProps) {
  const report = cacheLogger();
  let hint = "Check the generated project and run options.";
  try {
    const v = await eligible(props);
    report("checking device ABI");
    hint =
      v.os === "android"
        ? "Check adb devices and select an online device with --device <serial>."
        : "Use an arm64 simulator host.";
    const deps = selection(props, v);
    report(`required ABI: ${deps.required.join(", ")}`);
    hint = "";
    const r = await fetchVariant(v, props.fingerprintHash, deps);
    if (r.path === null) throw new Error(r.reason);
    // Native edits can land after handoff to Expo. Rechecking here would add a
    // full fingerprint pass to every hit and still leave that window open.
    let path = r.path;
    if (v.config === "release") {
      hint = "Check the Release repack tools and the working-tree bundle.";
      report("repacking Release with the working-tree bundle");
      const started = Date.now();
      try {
        path = await releaseOutput(path, v, props.projectRoot, deps, report);
      } catch (error) {
        report(
          `Release repack failed after ${formatDuration(Date.now() - started)}`,
        );
        throw error;
      }
      report(
        `Release repack finished in ${formatDuration(Date.now() - started)}`,
      );
    } else {
      report("debug bundle: loads from Metro");
    }
    report(`using cached build ${path}`);
    return path;
  } catch (e) {
    return miss(report, e, hint);
  }
}

export async function uploadBuildCache(_props: UploadBuildCacheProps) {
  return null;
}
