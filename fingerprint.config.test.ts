import childProcess from "node:child_process";
import fs, { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { HashSource } from "@expo/fingerprint";
import { createFingerprintFromSourcesAsync } from "@expo/fingerprint/build/hash/Hash";
import { normalizeOptionsAsync } from "@expo/fingerprint/build/Options";
import { TV_LAUNCH_LOGO_ASSET } from "./constants/TVLaunch";
import { fingerprint } from "./scripts/build-cache/fingerprint";

const config = require("./fingerprint.config.js");

const hashed = new Set<string>(
  config.extraSources.map((source: { filePath: string }) => source.filePath),
);

async function fingerprintWithFile(name: string, contents: string) {
  const originalRead = fs.readFileSync;
  // Spelled as the config spells it: path.join differs from it on Windows.
  const filePath = `${__dirname}/${name}`;
  const read = jest
    .spyOn(fs, "readFileSync")
    .mockImplementation((file, options) =>
      file === filePath ? contents : originalRead(file, options),
    );
  let extraSources: HashSource[] = [];
  try {
    jest.isolateModules(() => {
      extraSources = require("./fingerprint.config.js").extraSources;
    });
  } finally {
    read.mockRestore();
  }
  const options = await normalizeOptionsAsync(__dirname, {
    platforms: ["android"],
  });
  return createFingerprintFromSourcesAsync(extraSources, __dirname, options);
}

describe("fingerprint.config.js", () => {
  it("never hashes the per-build metadata in extra", () => {
    // app.config.ts writes the commit and run number into extra.build, so
    // hashing it would give every commit a new fingerprint.
    expect(config.sourceSkips).toContain("ExpoConfigExtraSection");
  });

  it("hashes the app extension sources", () => {
    // Config plugins copy targets/ in at prebuild, out of the fingerprint's sight.
    expect(hashed.has("targets")).toBe(true);
  });

  it("hashes the entire iOS scripts directory", () => {
    expect(config.extraSources).toContainEqual(
      expect.objectContaining({
        type: "dir",
        filePath: "scripts/ios",
      }),
    );
  });

  it("hashes the build workflow, which sets native build options", () => {
    // The Xcode and Java versions live there, out of the project's sight.
    expect(hashed.has(".github/workflows/build-apps.yml")).toBe(true);
  });

  it.each(["android", "android_tv"])(
    "excludes iOS-only sources from the %s CI fingerprint",
    (output) => {
      const workflow = readFileSync(
        path.join(__dirname, ".github/workflows/build-apps.yml"),
        "utf8",
      );
      const command = workflow
        .split("\n")
        .find((line) => line.trim().endsWith(`; ${output}=$HASH`));

      expect(command).toContain("--ignore-path 'scripts/ios/**/*'");
      // targets/ holds iOS and tvOS extension sources only; hashing them would
      // stop an Android binary from being reused for a Swift-only change.
      expect(command).toContain("--ignore-path 'targets/**/*'");
    },
  );

  // Build Apps must not compile the app again, on a Mac too, for a change to
  // how the cached debug builds are made.
  it("hashes the build cache workflow for the cached debug builds only", () => {
    const cacheSources = () => {
      let paths: string[] = [];
      jest.isolateModules(() => {
        paths = require("./fingerprint.config.js")
          .extraSources.map((source: { filePath?: string }) => source.filePath)
          .filter((file?: string) => file?.includes("build-cache"));
      });
      return paths;
    };
    expect(cacheSources()).toEqual([]);

    const spawn = jest.spyOn(childProcess, "spawnSync").mockReturnValue({
      status: 0,
      stdout: JSON.stringify({ hash: "", sources: [{ id: "expoConfig" }] }),
    } as never);
    fingerprint("android", false);
    const env = spawn.mock.calls[0][2]?.env as NodeJS.ProcessEnv;
    spawn.mockRestore();
    const environment = jest.replaceProperty(process, "env", env);
    expect(cacheSources()).toEqual([
      ".github/workflows/build-cache.yml",
      ".github/actions/build-cache",
    ]);
    environment.restore();
  });

  it("hashes the logo the Android TV launch screen plugin copies in", () => {
    expect(hashed).toContain(TV_LAUNCH_LOGO_ASSET.replace(/^\.\//, ""));
  });

  it("hashes every file the Expo config points to", () => {
    // @expo/fingerprint hashes the adaptive icon's foreground and background
    // but not its monochrome image, which the repack does not refresh either.
    const { expo } = JSON.parse(
      readFileSync(path.join(__dirname, "app.json"), "utf8"),
    );
    expect(expo.android.adaptiveIcon.monochromeImage).toBeDefined();
    expect(hashed).toContain(
      expo.android.adaptiveIcon.monochromeImage.replace(/^\.\//, ""),
    );
  });

  // A folder declared as a file fails the whole Android fingerprint (EISDIR).
  it("declares each hashed path as the file or folder it is", () => {
    for (const source of config.extraSources) {
      if (source.type !== "file" && source.type !== "dir") continue;
      const isDir = statSync(
        path.join(__dirname, source.filePath),
      ).isDirectory();
      expect([source.filePath, source.type]).toEqual([
        source.filePath,
        isDir ? "dir" : "file",
      ]);
    }
  });

  it("hashes the files config plugins copy in, the network security config among them", () => {
    expect(hashed.has("plugins")).toBe(true);
  });

  it("hashes the custom EAS build steps", () => {
    expect(hashed.has(".eas/build")).toBe(true);
  });

  // The fingerprint hashes the config as sorted JSON, so the order of the
  // plugins, which decides the native output, needs its own source.
  it("hashes the order of the config plugins", () => {
    const order = config.extraSources.find(
      (source: { id?: string }) => source.id === "configPluginOrder",
    );
    const { expo } = JSON.parse(
      readFileSync(path.join(__dirname, "app.json"), "utf8"),
    );
    expect(JSON.parse(order.contents)).toEqual(
      expo.plugins.map((plugin: string | unknown[]) =>
        Array.isArray(plugin) ? plugin[0] : plugin,
      ),
    );
  });

  // app.config.ts adds more of them, in an order of its own.
  it("changes the app.config.ts hash when its plugins are reordered", async () => {
    const appConfigHash = async (plugins: string[]) => {
      const fingerprint = await fingerprintWithFile(
        "app.config.ts",
        `export default { plugins: ${JSON.stringify(plugins)} };`,
      );
      return fingerprint.sources.find((source) =>
        source.reasons.includes(
          "Config plugins app.config.ts adds, in its order",
        ),
      )?.hash;
    };
    const before = await appConfigHash(["first", "second"]);
    const after = await appConfigHash(["second", "first"]);
    expect(before).toEqual(expect.any(String));
    expect(after).toEqual(expect.any(String));
    expect(after).not.toBe(before);
  });

  it("changes the fingerprint when only a git dependency revision changes", async () => {
    const withRevision = (revision: string) =>
      fingerprintWithFile(
        "package.json",
        JSON.stringify({
          dependencies: {
            "native-dependency": `github:example/native-dependency#${revision}`,
          },
        }),
      );
    const before = await withRevision("d371784");
    const after = await withRevision("badcafe");
    expect(after.hash).not.toBe(before.hash);
  });

  it("lists non-semver specs from both dependency groups in package order", async () => {
    const fingerprint = await fingerprintWithFile(
      "package.json",
      JSON.stringify({
        dependencies: {
          tarball: "https://example.com/pkg.tgz",
          exact: "1.0.0",
        },
        devDependencies: { range: "^1.2 || ~2.0", local: "file:../local" },
      }),
    );
    expect(fingerprint.sources).toContainEqual(
      expect.objectContaining({
        type: "contents",
        id: "nonSemverDependencySpecs",
        contents: JSON.stringify([
          ["local", "file:../local"],
          ["tarball", "https://example.com/pkg.tgz"],
        ]),
      }),
    );
  });

  it("hashes every file passed as a config plugin option", () => {
    // The tvOS icons once missed this: a new icon would have shipped in a
    // repacked IPA with the old one still inside.
    const { expo } = JSON.parse(
      readFileSync(path.join(__dirname, "app.json"), "utf8"),
    );
    const optionFiles = JSON.stringify(
      expo.plugins.filter(Array.isArray).map((p: unknown[]) => p.slice(1)),
    )
      .match(/"\.\/[^"]+"/g)
      ?.map((quoted) => quoted.slice(3, -1))
      .filter((file) => existsSync(path.join(__dirname, file)));

    expect(optionFiles?.length).toBeGreaterThan(0);
    for (const file of optionFiles ?? []) {
      expect(hashed).toContain(file);
    }
  });
});
