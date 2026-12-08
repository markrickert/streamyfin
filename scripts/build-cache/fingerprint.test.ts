import { FINGERPRINT_TIMEOUT_MS } from "../../constants/BuildCache";
import { hashFor } from "./fingerprint";
import { defaultRun, type RunProcess, repoRoot } from "./process";

const validOutput = (hash = "a".repeat(40)) =>
  JSON.stringify({
    hash,
    sources: [{ id: "expoConfig" }, { id: "packageJson" }],
  });

describe("hashFor", () => {
  it("bounds the fingerprint subprocess so a stuck run falls back", () => {
    let seenTimeout: number | undefined;
    const run: RunProcess = (_cmd, _args, { timeout }) => {
      seenTimeout = timeout;
      return { status: 0, stdout: validOutput(), stderr: "" };
    };

    hashFor({ os: "ios", form: "phone" }, { run, env: {} });
    expect(seenTimeout).toBe(FINGERPRINT_TIMEOUT_MS);
  });

  it("sets EXPO_TV=0 for phone and EXPO_TV=1 for tv", () => {
    const seenEnv: Array<string | undefined> = [];
    const run: RunProcess = (_cmd, _args, { env }) => {
      seenEnv.push(env.EXPO_TV);
      return { status: 0, stdout: validOutput(), stderr: "" };
    };

    hashFor({ os: "ios", form: "phone" }, { run, env: {} });
    hashFor({ os: "ios", form: "tv" }, { run, env: {} });
    expect(seenEnv).toEqual(["0", "1"]);
  });

  it("passes repoRoot as cwd when spawning fingerprint", () => {
    let seenCwd: string | undefined;
    const run: RunProcess = (_cmd, _args, { cwd }) => {
      seenCwd = cwd;
      return { status: 0, stdout: validOutput(), stderr: "" };
    };

    hashFor({ os: "ios", form: "phone" }, { run, env: {} });
    expect(seenCwd).toBe(repoRoot());
  });

  it("adds Android ignore paths only for android and never for ios", () => {
    const calls: Array<readonly string[]> = [];
    const run: RunProcess = (_cmd, args) => {
      calls.push(args);
      return { status: 0, stdout: validOutput(), stderr: "" };
    };

    hashFor({ os: "ios", form: "phone" }, { run, env: {} });
    hashFor({ os: "android", form: "phone" }, { run, env: {} });

    expect(calls[0]).toEqual([
      require.resolve("@expo/fingerprint/bin/cli.js"),
      "fingerprint:generate",
      "--platform",
      "ios",
    ]);
    expect(calls[1]).toEqual([
      require.resolve("@expo/fingerprint/bin/cli.js"),
      "fingerprint:generate",
      "--platform",
      "android",
      "--ignore-path",
      "scripts/ios/**/*",
      "--ignore-path",
      "targets/**/*",
    ]);
  });

  it("returns the hash when expoConfig is present in sources", () => {
    const run: RunProcess = () => ({
      status: 0,
      stdout: validOutput("b".repeat(40)),
      stderr: "",
    });
    expect(hashFor({ os: "android", form: "tv" }, { run, env: {} })).toBe(
      "b".repeat(40),
    );
  });

  it.each(["null", "42", '"text"'])(
    "rejects fingerprint output %s that is not an object",
    (stdout) => {
      const run: RunProcess = () => ({ status: 0, stdout, stderr: "" });
      expect(() =>
        hashFor({ os: "ios", form: "phone" }, { run, env: {} }),
      ).toThrow("Invalid fingerprint JSON");
    },
  );

  it("throws when sources has no expoConfig entry", () => {
    const run: RunProcess = () => ({
      status: 0,
      stdout: JSON.stringify({
        hash: "bad-hash",
        sources: [{ id: "packageJson" }],
      }),
      stderr: "",
    });
    expect(() =>
      hashFor({ os: "ios", form: "phone" }, { run, env: {} }),
    ).toThrow(/Expo config/);
  });

  it("throws when the fingerprint command exits non-zero", () => {
    const run: RunProcess = () => ({
      status: 1,
      stdout: "",
      stderr: "boom",
    });
    expect(() =>
      hashFor({ os: "android", form: "phone" }, { run, env: {} }),
    ).toThrow(/boom/);
  });

  it("folds spawnSync error messages into stderr in defaultRun", () => {
    const result = defaultRun("streamyfin-nonexistent-binary-for-test", [], {
      env: {},
    });
    expect(result.status).toBeNull();
    expect(result.stderr).toContain("ENOENT");
  });
});

it("keeps native configuration inputs and strips credentials from the hash process", () => {
  const env = {
    GITHUB_TOKEN: "private-github",
    GH_TOKEN: "private-gh",
    SENTRY_AUTH_TOKEN: "upload",
    REPACK_IOS_BUILD_NUMBER: "123",
  };
  const run: RunProcess = (_cmd, _args, opts) => {
    expect(opts.env).toMatchObject({
      SENTRY_AUTH_TOKEN: "upload",
      REPACK_IOS_BUILD_NUMBER: "123",
    });
    expect(opts.env).not.toHaveProperty("GITHUB_TOKEN");
    expect(opts.env).not.toHaveProperty("GH_TOKEN");
    return {
      status: 1,
      stdout: "",
      stderr:
        "private-github private-gh upload https://example.com/file?signature=private-query",
    };
  };
  expect(() => hashFor({ os: "ios", form: "phone" }, { env, run })).toThrow(
    /\[redacted\]/,
  );
  expect(() => hashFor({ os: "ios", form: "phone" }, { env, run })).not.toThrow(
    /private-|upload/,
  );
});
it("rejects malformed hashes even when the config source is present", () => {
  expect(() =>
    hashFor(
      { os: "ios", form: "tv" },
      { run: () => ({ status: 0, stdout: validOutput("../bad"), stderr: "" }) },
    ),
  ).toThrow(/valid hash/);
});
