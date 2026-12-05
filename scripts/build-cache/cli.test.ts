import { type CliDeps, runCli } from "./cli";
import type { FetchLike } from "./github";
import { artifactName, VARIANTS, variantById } from "./variants";

const makeHarness = (overrides: Partial<CliDeps> = {}) => {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const deps: CliDeps = {
    stdout: (msg) => stdoutChunks.push(msg),
    stderr: (msg) => stderrChunks.push(msg),
    env: { TEST_ENV: "1" },
    ...overrides,
  };
  return {
    deps,
    stdout: () => stdoutChunks.join(""),
    stderr: () => stderrChunks.join(""),
  };
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("build-cache cli", () => {
  it("prints fingerprint hash and exits 0 for hash subcommand", async () => {
    const hashFor = jest.fn(() => "deadbeef");
    const { deps, stdout, stderr } = makeHarness({ hashFor });

    const code = await runCli(["hash", "android", "phone"], deps);

    expect(code).toBe(0);
    expect(stdout().trim()).toBe("deadbeef");
    expect(stderr()).toBe("");
    expect(hashFor).toHaveBeenCalledWith(
      { os: "android", form: "phone" },
      { env: { TEST_ENV: "1" } },
    );
  });

  it("prints artifact name and exits 0 for name subcommand", async () => {
    const hashFor = jest.fn(() => "computed123");
    const variant = variantById("android-phone-debug-device-debugkey")!;

    const explicit = makeHarness({ hashFor });
    const explicitCode = await runCli(
      ["name", variant.id, "explicit456"],
      explicit.deps,
    );
    expect(explicitCode).toBe(0);
    expect(explicit.stdout().trim()).toBe(artifactName(variant, "explicit456"));
    expect(hashFor).not.toHaveBeenCalled();

    const computed = makeHarness({ hashFor });
    const computedCode = await runCli(["name", variant.id], computed.deps);
    expect(computedCode).toBe(0);
    expect(computed.stdout().trim()).toBe(artifactName(variant, "computed123"));
    expect(hashFor).toHaveBeenCalledWith(
      { os: "android", form: "phone" },
      { env: { TEST_ENV: "1" } },
    );
  });

  it("exits 2 and prints reason to stderr when hashFor fails in name or needs-build", async () => {
    const variant = variantById("android-phone-debug-device-debugkey")!;
    const failingHash = () => {
      throw new Error("fingerprint exploded");
    };

    for (const argv of [
      ["name", variant.id],
      ["needs-build", variant.id],
    ]) {
      const { deps, stdout, stderr } = makeHarness({ hashFor: failingHash });
      const code = await runCli(argv, deps);
      expect(code).toBe(2);
      expect(stdout()).toBe("");
      expect(stderr()).toContain("fingerprint exploded");
    }
  });

  it("handles needs-build printing build or skip with exit 0, and exit 2 on lookup failure", async () => {
    const variant = variantById("ios-phone-debug-simulator-unsigned")!;
    const name = artifactName(variant, "fp123");
    const farFuture = new Date(
      Date.now() + 30 * 24 * 60 * 60 * 1000,
    ).toISOString();

    const baseEnv = {
      GITHUB_TOKEN: "tok",
      GITHUB_REPOSITORY: "streamyfin/streamyfin",
      REPOSITORY_ID: "1000",
    };

    const skipFetch: FetchLike = async (url) => {
      if (url.includes("/pulls/42/commits")) {
        return jsonResponse([{ sha: "pr-sha-1" }]);
      }
      expect(url).toContain(encodeURIComponent(name));
      return jsonResponse({
        total_count: 1,
        artifacts: [
          {
            id: 1,
            name,
            expired: false,
            created_at: "2026-11-20T00:00:00Z",
            expires_at: farFuture,
            workflow_run: {
              id: 50,
              head_branch: "feat/test",
              head_repository_id: 1000,
              head_sha: "pr-sha-1",
              repository_id: 1000,
            },
          },
        ],
      });
    };

    const skipHarness = makeHarness({
      hashFor: () => "fp123",
      fetch: skipFetch,
      env: {
        ...baseEnv,
        PR_NUMBER: "42",
        PR_HEAD_REF: "feat/test",
        PR_HEAD_REPO_ID: "1000",
      },
    });
    expect(await runCli(["needs-build", variant.id], skipHarness.deps)).toBe(0);
    expect(skipHarness.stdout().trim()).toBe("skip");
    expect(skipHarness.stderr()).toBe("");

    const branchHarness = makeHarness({
      fetch: skipFetch,
      env: {
        ...baseEnv,
        GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_REF_TYPE: "branch",
        GITHUB_REF_NAME: "feat/test",
      },
    });
    expect(
      await runCli(["needs-build", variant.id, "fp123"], branchHarness.deps),
    ).toBe(0);
    expect(branchHarness.stdout().trim()).toBe("skip");
    expect(branchHarness.stderr()).toBe("");

    const buildHarness = makeHarness({
      hashFor: () => "fp123",
      fetch: async () => jsonResponse({ total_count: 0, artifacts: [] }),
      env: baseEnv,
    });
    expect(await runCli(["needs-build", variant.id], buildHarness.deps)).toBe(
      0,
    );
    expect(buildHarness.stdout().trim()).toBe("build");
    expect(buildHarness.stderr()).toBe("");

    const failHarness = makeHarness({
      hashFor: () => "fp123",
      fetch: async () => new Response("Server Error", { status: 500 }),
      env: baseEnv,
    });
    expect(await runCli(["needs-build", variant.id], failHarness.deps)).toBe(2);
    expect(failHarness.stdout()).toBe("");
    expect(failHarness.stderr()).toContain("500");

    const missingEnvHarness = makeHarness({
      hashFor: () => "fp123",
      env: {},
    });
    expect(
      await runCli(["needs-build", variant.id], missingEnvHarness.deps),
    ).toBe(2);
    expect(missingEnvHarness.stdout()).toBe("");
    expect(missingEnvHarness.stderr().length).toBeGreaterThan(0);
  });

  it("skips hashFor when needs-build receives an explicit hash and calls it when omitted", async () => {
    const variant = variantById("ios-phone-debug-simulator-unsigned")!;
    const baseEnv = {
      GITHUB_TOKEN: "tok",
      GITHUB_REPOSITORY: "streamyfin/streamyfin",
      REPOSITORY_ID: "1000",
    };

    const explicitHashFor = jest.fn(() => "computed-fp");
    const explicitFetch: FetchLike = async (url) => {
      expect(url).toContain(
        encodeURIComponent(artifactName(variant, "explicit-fp")),
      );
      return jsonResponse({ total_count: 0, artifacts: [] });
    };
    const explicitHarness = makeHarness({
      hashFor: explicitHashFor,
      fetch: explicitFetch,
      env: baseEnv,
    });
    expect(
      await runCli(
        ["needs-build", variant.id, "explicit-fp"],
        explicitHarness.deps,
      ),
    ).toBe(0);
    expect(explicitHarness.stdout().trim()).toBe("build");
    expect(explicitHashFor).not.toHaveBeenCalled();

    const omittedHashFor = jest.fn(() => "computed-fp");
    const omittedFetch: FetchLike = async (url) => {
      expect(url).toContain(
        encodeURIComponent(artifactName(variant, "computed-fp")),
      );
      return jsonResponse({ total_count: 0, artifacts: [] });
    };
    const omittedHarness = makeHarness({
      hashFor: omittedHashFor,
      fetch: omittedFetch,
      env: baseEnv,
    });
    expect(await runCli(["needs-build", variant.id], omittedHarness.deps)).toBe(
      0,
    );
    expect(omittedHarness.stdout().trim()).toBe("build");
    expect(omittedHashFor).toHaveBeenCalledWith(
      { os: "ios", form: "phone" },
      { env: baseEnv },
    );
  });

  it("returns 64 on usage errors and prints valid variant ids on unknown variant", async () => {
    const cases: string[][] = [
      [],
      ["bogus"],
      ["hash", "windows", "phone"],
      ["hash", "ios", "watch"],
      ["name"],
      ["needs-build"],
      ["needs-build", "ios-phone-debug-simulator-unsigned", "fp123", "extra"],
      ["repack"],
      ["repack", "android-phone-debug-device-debugkey", "src"],
      ["repack", "android-phone-debug-device-debugkey", "src", "out", "--bad"],
    ];

    for (const argv of cases) {
      const { deps, stdout, stderr } = makeHarness();
      const code = await runCli(argv, deps);
      expect(code).toBe(64);
      expect(stdout()).toBe("");
      expect(stderr().trim().length).toBeGreaterThan(0);
    }

    const unknownHarness = makeHarness();
    const unknownCode = await runCli(["name", "nope"], unknownHarness.deps);
    expect(unknownCode).toBe(64);
    for (const variant of VARIANTS) {
      expect(unknownHarness.stderr()).toContain(variant.id);
    }
  });
});
