import fs, {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import JSZip from "jszip";
import {
  CACHE_ENTRY_MARKER,
  GH_TOKEN_TIMEOUT_MS,
  MAX_DOWNLOAD_BYTES,
} from "../../constants/BuildCache";
import {
  type FetchDeps,
  type FetchLike,
  fetchVariant,
  InspectionUnavailable,
  prune,
  resolveCacheDir,
} from "./fetch";
import { artifactName, variantById } from "./variants";

const apkVariant = variantById("android-phone-debug-device-debugkey")!;

const itUnlessRoot = process.getuid?.() === 0 ? it.skip : it;

const makeTempDir = () => mkdtempSync(join(tmpdir(), "streamyfin-cache-test-"));

const restorePermissions = (dir: string) => {
  if (!existsSync(dir)) return;
  chmodSync(dir, 0o755);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) restorePermissions(fullPath);
  }
};

describe("resolveCacheDir", () => {
  it("uses macOS Library/Caches on darwin and XDG_CACHE_HOME elsewhere", () => {
    expect(
      resolveCacheDir({
        env: {},
        homedir: () => "/Users/dev",
        platform: () => "darwin",
      }),
    ).toBe("/Users/dev/Library/Caches/streamyfin-native");

    expect(
      resolveCacheDir({
        env: { XDG_CACHE_HOME: "/tmp/xdg" },
        homedir: () => "/home/dev",
        platform: () => "linux",
      }),
    ).toBe("/tmp/xdg/streamyfin-native");
  });
});

describe("prune", () => {
  let cacheDir: string;
  const nowMs = 1_700_000_000_000;
  const dayMs = 24 * 60 * 60 * 1000;

  const createEntry = (name: string, bytes: number, ageMs: number) => {
    const dir = join(cacheDir, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, ".streamyfin-cache-entry"), "");
    writeFileSync(join(dir, "app.apk"), Buffer.alloc(bytes, 1));
    const ts = (nowMs - ageMs) / 1000;
    utimesSync(dir, ts, ts);
    utimesSync(join(dir, CACHE_ENTRY_MARKER), ts, ts);
    return dir;
  };

  beforeEach(() => {
    cacheDir = makeTempDir();
  });

  afterEach(() => {
    restorePermissions(cacheDir);
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it("removes entries older than 7 days and then least-recently-accessed over budget", () => {
    createEntry("expired-entry", 100, 8 * dayMs);
    createEntry("older-lru", 600, 3 * dayMs);
    createEntry("newer-lru", 600, 1 * dayMs);

    const recentScan = nowMs / 1000;
    utimesSync(join(cacheDir, "older-lru"), recentScan, recentScan);

    // Budget = 1000 bytes (approx 1e-6 GB) so older-lru must be evicted after expired-entry.
    const maxGb = String(1000 / (1024 * 1024 * 1024));
    const result = prune({
      cacheDir,
      env: { STREAMYFIN_BUILD_CACHE_MAX_GB: maxGb },
      now: () => nowMs,
    });

    expect(result.removed).toEqual(["expired-entry", "older-lru"]);
    expect(result.remainingBytes).toBe(600);
    expect(result.freedBytes).toBe(700);
  });

  it("expires an unused entry on day eight despite a prune scan on day six", () => {
    const dir = join(cacheDir, "unused");
    const marker = join(dir, CACHE_ENTRY_MARKER);
    const published = 1_700_000_000;
    const day = 24 * 60 * 60;
    mkdirSync(dir);
    writeFileSync(marker, "");
    utimesSync(marker, published, published);
    utimesSync(dir, published, published);

    const pruneOnDay = (days: number) =>
      prune({ cacheDir, env: {}, now: () => (published + days * day) * 1000 });
    expect(pruneOnDay(6).removed).toEqual([]);
    utimesSync(dir, published + 6 * day, published);
    expect(pruneOnDay(8).removed).toEqual(["unused"]);
  });

  it("keeps entries just under 7 days and removes entries just over 7 days", () => {
    createEntry("just-under", 100, 7 * dayMs - 1000);
    createEntry("just-over", 100, 7 * dayMs + 1000);

    const result = prune({
      cacheDir,
      env: {},
      now: () => nowMs,
    });

    expect(result.removed).toEqual(["just-over"]);
    expect(existsSync(join(cacheDir, "just-under"))).toBe(true);
    expect(existsSync(join(cacheDir, "just-over"))).toBe(false);
    expect(result.remainingBytes).toBe(100);
  });
  it("counts leased entries toward the budget and keeps them even when they exceed it", () => {
    for (const name of ["leased", "idle"]) {
      const dir = join(cacheDir, name);
      mkdirSync(dir);
      writeFileSync(join(dir, ".streamyfin-cache-entry"), "");
      writeFileSync(join(dir, "app.apk"), Buffer.alloc(600));
    }
    writeFileSync(join(cacheDir, "leased", `.pid-${process.pid}`), "");
    const budget = (bytes: number) => ({
      cacheDir,
      env: { STREAMYFIN_BUILD_CACHE_MAX_GB: String(bytes / 1024 ** 3) },
    });
    expect(prune(budget(1000))).toMatchObject({
      removed: ["idle"],
      freedBytes: 600,
      remainingBytes: 600,
    });
    expect(prune(budget(500))).toMatchObject({
      removed: [],
      freedBytes: 0,
      remainingBytes: 600,
    });
    expect(existsSync(join(cacheDir, "leased", "app.apk"))).toBe(true);
  });

  it("drops leases whose owner is gone and keeps live ones", () => {
    const entry = join(cacheDir, "entry");
    mkdirSync(entry);
    writeFileSync(join(entry, ".streamyfin-cache-entry"), "");
    writeFileSync(join(entry, ".pid-2147483647"), "");
    writeFileSync(join(entry, `.pid-${process.pid}`), "");
    prune({ cacheDir, env: {} });
    expect(readdirSync(entry).sort()).toEqual([
      `.pid-${process.pid}`,
      ".streamyfin-cache-entry",
    ]);
  });

  it("keeps the ownership marker until the rest of a leaked entry is gone", () => {
    const hourMs = 60 * 60 * 1000;
    createEntry(".trash-half", 100, 2 * hourMs);
    const realRm = fs.rmSync;
    const remove = jest.spyOn(fs, "rmSync");
    remove.mockImplementation(((path, options) => {
      if (String(path).endsWith("app.apk")) throw new Error("EIO");
      return realRm(path, options);
    }) as typeof fs.rmSync);
    try {
      const result = prune({ cacheDir, env: {}, now: () => nowMs });
      expect(result.removed).toEqual([]);
    } finally {
      remove.mockRestore();
    }
    // Prune renames the entry to a fresh .trash-* before deleting it.
    const [leftover] = readdirSync(cacheDir);
    expect(existsSync(join(cacheDir, leftover, CACHE_ENTRY_MARKER))).toBe(true);
    const old = (nowMs - 2 * hourMs) / 1000;
    utimesSync(join(cacheDir, leftover), old, old);
    expect(prune({ cacheDir, env: {}, now: () => nowMs }).removed).toEqual([
      leftover,
    ]);
  });

  it("removes .tmp-* and .trash-* entries older than 1 hour while keeping newer ones and counting cache entries", () => {
    const hourMs = 60 * 60 * 1000;

    const createDir = (
      name: string,
      bytes: number,
      ageMs: number,
      owned = false,
    ) => {
      const dir = join(cacheDir, name);
      mkdirSync(dir, { recursive: true });
      if (owned) writeFileSync(join(dir, ".streamyfin-cache-entry"), "");
      writeFileSync(join(dir, "file.bin"), Buffer.alloc(bytes, 1));
      const ts = (nowMs - ageMs) / 1000;
      utimesSync(dir, ts, ts);
    };

    createDir(".tmp-leaked", 500, hourMs + 60_000, true);
    createDir(".trash-leaked", 500, hourMs + 60_000, true);
    createDir(".tmp-active", 500, hourMs - 60_000, true);
    createDir(".trash-recent", 500, hourMs - 60_000, true);
    createDir("live-entry", 400, 10_000, true);

    const result = prune({
      cacheDir,
      env: {},
      now: () => nowMs,
    });

    expect(result.removed.sort()).toEqual([".tmp-leaked", ".trash-leaked"]);
    expect(existsSync(join(cacheDir, ".tmp-active"))).toBe(true);
    expect(existsSync(join(cacheDir, ".trash-recent"))).toBe(true);
    expect(existsSync(join(cacheDir, "live-entry"))).toBe(true);
    expect(result.remainingBytes).toBe(400);
  });

  it("never deletes directories the build cache did not write", () => {
    // A shared STREAMYFIN_BUILD_CACHE_DIR can hold anything; none of these
    // are build-cache entries: no marker file, no streamyfin- name.
    const foreignNames = [
      "backups",
      ".tmp-foreign",
      ".trash-foreign",
      "expired-entry",
    ];
    for (const foreign of foreignNames) {
      const dir = join(cacheDir, foreign);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "data.bin"), Buffer.alloc(100, 1));
      const ts = (nowMs - 30 * dayMs) / 1000;
      utimesSync(dir, ts, ts);
    }
    // An unmarked directory can belong to another tool even when its name matches.
    const legacy = join(
      cacheDir,
      "streamyfin-android-phone-debug-device-debugkey-r1-fp-old",
    );
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, "app.apk"), Buffer.alloc(100, 1));
    const ts = (nowMs - 30 * dayMs) / 1000;
    utimesSync(legacy, ts, ts);

    const result = prune({ cacheDir, env: {}, now: () => nowMs });

    expect(result.removed).toEqual([]);
    expect(existsSync(legacy)).toBe(true);
    for (const foreign of foreignNames) {
      expect(existsSync(join(cacheDir, foreign))).toBe(true);
    }
    expect(result.freedBytes).toBe(0);
  });
  it("keeps a build acquired by Expo while pruning is in progress", () => {
    const entry = join(cacheDir, "expired-entry");
    mkdirSync(entry);
    writeFileSync(join(entry, ".streamyfin-cache-entry"), "");
    writeFileSync(join(entry, "app.apk"), "binary");
    utimesSync(entry, 1, 1);
    utimesSync(join(entry, CACHE_ENTRY_MARKER), 1, 1);
    const write = fs.writeFileSync;
    const spy = jest
      .spyOn(fs, "writeFileSync")
      .mockImplementation((path, data, opts) => {
        write(path, data, opts);
        if (basename(String(path)).startsWith(".retire-"))
          write(join(entry, `.pid-${process.pid}`), "");
      });
    try {
      expect(prune({ cacheDir, env: {} }).removed).toEqual([]);
      expect(readFileSync(join(entry, "app.apk"), "utf8")).toBe("binary");
      expect(existsSync(join(entry, `.pid-${process.pid}`))).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps an expired entry whose last-used marker was refreshed while pruning", () => {
    createEntry("expired-entry", 100, 8 * dayMs);
    const entry = join(cacheDir, "expired-entry");
    const marker = join(entry, CACHE_ENTRY_MARKER);
    const write = fs.writeFileSync;
    const claim = jest
      .spyOn(fs, "writeFileSync")
      .mockImplementation((path, data, opts) => {
        if (basename(String(path)).startsWith(".retire-")) {
          // Expo used the entry and released its lease before prune claimed it.
          const fresh = nowMs / 1000;
          utimesSync(marker, fresh, fresh);
        }
        write(path, data, opts);
      });
    try {
      const result = prune({ cacheDir, env: {}, now: () => nowMs });
      expect(result).toEqual({
        removed: [],
        freedBytes: 0,
        remainingBytes: 100,
        skipped: [],
      });
      expect(existsSync(join(entry, "app.apk"))).toBe(true);
    } finally {
      claim.mockRestore();
    }
  });

  it("enforces the default 10 GB cap when STREAMYFIN_BUILD_CACHE_MAX_GB is unset", () => {
    const sixGb = 6 * 1024 * 1024 * 1024;

    const createSparseEntry = (name: string, ageMs: number) => {
      const dir = join(cacheDir, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, ".streamyfin-cache-entry"), "");
      const filePath = join(dir, "app.apk");
      writeFileSync(filePath, "");
      truncateSync(filePath, sixGb);
      const ts = (nowMs - ageMs) / 1000;
      utimesSync(dir, ts, ts);
      utimesSync(join(dir, CACHE_ENTRY_MARKER), ts, ts);
    };

    createSparseEntry("older-6gb", 20_000);
    createSparseEntry("newer-6gb", 10_000);

    const result = prune({
      cacheDir,
      env: {},
      now: () => nowMs,
    });

    expect(result.removed).toEqual(["older-6gb"]);
    expect(result.remainingBytes).toBe(sixGb);
    expect(existsSync(join(cacheDir, "newer-6gb"))).toBe(true);
  });

  itUnlessRoot(
    "records EACCES on a read-only entry while pruning remaining entries",
    () => {
      const lockedPath = createEntry("locked-entry", 200, 8 * dayMs);
      createEntry("expired-ok", 300, 8 * dayMs);
      createEntry("live-entry", 400, 1 * dayMs);

      // 0o500 allows statSync/readdirSync for sizing while blocking unlink inside locked-entry.
      chmodSync(lockedPath, 0o500);

      const result = prune({
        cacheDir,
        env: {},
        now: () => nowMs,
      });

      expect(result.removed).toEqual(["expired-ok"]);
      expect(result.skipped).toEqual([
        {
          name: "locked-entry",
          code: expect.stringMatching(/^(EACCES|ENOTEMPTY)$/),
        },
      ]);
      expect(result.remainingBytes).toBe(600);
      expect(existsSync(join(cacheDir, "expired-ok"))).toBe(false);
      expect(existsSync(join(cacheDir, "live-entry"))).toBe(true);
      expect(existsSync(lockedPath)).toBe(true);
    },
  );
});

describe("binary lookup and publication", () => {
  let dir: string;
  let deps: FetchDeps;
  const hash = "b".repeat(40);
  beforeEach(() => {
    dir = makeTempDir();
    deps = {
      cacheDir: join(dir, "cache"),
      env: {},
      inspect: (path) => {
        const abis = readFileSync(path, "utf8");
        if (!abis) throw new Error("invalid APK");
        return abis.split(" ");
      },
      required: ["x86_64"],
      run: () => ({ status: 1, stdout: "", stderr: "" }),
    };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const seedCi = (abis: string, namespace = "streamyfin_streamyfin") => {
    const entry = join(
      deps.cacheDir!,
      `${namespace}--${artifactName(apkVariant, hash)}`,
    );
    mkdirSync(entry, { recursive: true });
    writeFileSync(join(entry, ".streamyfin-cache-entry"), "");
    const apk = join(entry, "Streamyfin.apk");
    writeFileSync(apk, abis);
    return apk;
  };
  describe("checkout repositories", () => {
    const upstream = "streamyfin/streamyfin";
    const fork = "contributor/client";
    const empty = () => Response.json({ total_count: 0, artifacts: [] });
    const metadata = (id: number) =>
      Response.json({
        id,
        fork: true,
        parent: { full_name: "Streamyfin/Streamyfin" },
      });
    const listing = (id: number) =>
      Response.json({
        total_count: 1,
        artifacts: [
          {
            id: 7,
            name: artifactName(apkVariant, hash),
            expired: false,
            created_at: "2026-01-01",
            workflow_run: { id: 42, repository_id: id, head_repository_id: id },
          },
        ],
      });
    const download = async () =>
      new Response(
        await new JSZip()
          .file("app.apk", "x86_64")
          .generateAsync({ type: "arraybuffer" }),
      );
    const http = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>();
    const run = jest.fn((cmd: string) => ({
      status: cmd === "git" ? 0 : 1,
      stderr: "",
      stdout:
        cmd === "git"
          ? [
              "zulu https://github.com/example/last.git (fetch)",
              "alpha ssh://git@github.com/example/second (fetch)",
              "alias https://github.com/Contributor/Client (fetch)",
              "mirror https://github.com.example.com/example/ignored.git (fetch)",
              "origin git@github.com:contributor/client.git (fetch)",
              "origin git@github.com:contributor/client.git (push)",
              "upstream https://github.com/Streamyfin/Streamyfin (fetch)",
            ].join("\n")
          : "",
    }));
    const log = jest.fn();
    const paths = () => http.mock.calls.map(([url]) => new URL(url).pathname);
    beforeEach(() => {
      http.mockReset();
      run.mockClear();
      log.mockClear();
      Object.assign(deps, {
        fetch: http,
        run,
        log,
        env: { GITHUB_TOKEN: "credential" },
      });
    });
    it("uses an upstream hit without looking up any fork", async () => {
      http
        .mockResolvedValueOnce(metadata(1))
        .mockResolvedValueOnce(listing(1))
        .mockResolvedValueOnce(await download());
      expect((await fetchVariant(apkVariant, hash, deps)).path).toContain(
        "streamyfin_streamyfin--",
      );
      expect(paths()).toEqual([
        `/repos/${upstream}`,
        `/repos/${upstream}/actions/artifacts`,
        `/repos/${upstream}/actions/artifacts/7/zip`,
      ]);
      expect(log).toHaveBeenCalledWith(
        `[build cache] GitHub cache hit from ${upstream}`,
      );
    });
    it.each(["miss", "403"])(
      "uses the origin fork after an upstream %s",
      async (outcome) => {
        http
          .mockResolvedValueOnce(metadata(1))
          .mockResolvedValueOnce(
            outcome === "miss"
              ? empty()
              : Response.json({ message: "Forbidden" }, { status: 403 }),
          )
          .mockResolvedValueOnce(metadata(2))
          .mockResolvedValueOnce(listing(2))
          .mockResolvedValueOnce(await download());
        expect((await fetchVariant(apkVariant, hash, deps)).path).toContain(
          "contributor_client--",
        );
        expect(paths()).toEqual([
          `/repos/${upstream}`,
          `/repos/${upstream}/actions/artifacts`,
          `/repos/${fork}`,
          `/repos/${fork}/actions/artifacts`,
          `/repos/${fork}/actions/artifacts/7/zip`,
        ]);
        for (const [, init] of http.mock.calls)
          expect(init?.headers).toMatchObject({
            Authorization: "Bearer credential",
          });
        expect(log).toHaveBeenCalledWith(
          `[build cache] detected fork ${fork} (remote origin)`,
        );
        if (outcome === "403")
          expect(log).toHaveBeenCalledWith(
            expect.stringContaining(
              "Check fine-grained token repository access or SSO.",
            ),
          );
      },
    );
    it("checks SSH and HTTPS remotes in order, skipping unrelated repos and failed lookups", async () => {
      http
        .mockResolvedValueOnce(metadata(1))
        .mockResolvedValueOnce(empty())
        .mockResolvedValueOnce(
          Response.json({
            id: 2,
            fork: true,
            parent: { full_name: "example/unrelated" },
          }),
        )
        .mockResolvedValueOnce(Response.json({}, { status: 404 }))
        .mockResolvedValueOnce(metadata(4))
        .mockResolvedValueOnce(empty());
      const result = await fetchVariant(apkVariant, hash, deps);
      expect(paths()).toEqual([
        `/repos/${upstream}`,
        `/repos/${upstream}/actions/artifacts`,
        `/repos/${fork}`,
        "/repos/example/second",
        "/repos/example/last",
        "/repos/example/last/actions/artifacts",
      ]);
      expect(result.reason).toMatch(
        /streamyfin\/streamyfin.*No matching.*contributor\/client.*not a fork.*example\/second.*lookup failed.*example\/last.*No matching/i,
      );
      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(/mirror.*not GitHub/i),
      );
      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(
          /candidate repositories: streamyfin\/streamyfin, contributor\/client, example\/second, example\/last/,
        ),
      );
    });
    it("uses the origin disk namespace offline before requesting credentials", async () => {
      deps.env = {};
      const saved = seedCi("x86_64", "contributor_client");
      expect((await fetchVariant(apkVariant, hash, deps)).path).toBe(saved);
      expect(run.mock.calls.map(([cmd]) => cmd)).toEqual(["git"]);
      expect(http).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        `[build cache] disk cache hit from ${fork}`,
      );
    });
    it("uses the origin disk entry when the upstream entry disappears during lookup", async () => {
      deps.env = {};
      const entry = dirname(seedCi("x86_64"));
      const saved = seedCi("x86_64", "contributor_client");
      const stat = fs.lstatSync;
      const disappearing = jest.spyOn(fs, "lstatSync").mockImplementation(((
        path,
        options,
      ) => {
        if (path === entry) fs.renameSync(entry, join(dir, "retired-upstream"));
        return stat(path, options);
      }) as typeof fs.lstatSync);
      try {
        expect((await fetchVariant(apkVariant, hash, deps)).path).toBe(saved);
        expect(http).not.toHaveBeenCalled();
      } finally {
        disappearing.mockRestore();
      }
    });
    it("replaces both the disk and GitHub candidate lists with the override", async () => {
      seedCi("x86_64");
      seedCi("x86_64", "contributor_client");
      deps.env!.STREAMYFIN_BUILD_CACHE_REPO = "Custom/Only";
      http
        .mockResolvedValueOnce(Response.json({ id: 3 }))
        .mockResolvedValueOnce(empty());
      expect((await fetchVariant(apkVariant, hash, deps)).path).toBeNull();
      expect(paths()).toEqual([
        "/repos/custom/only",
        "/repos/custom/only/actions/artifacts",
      ]);
      expect(run).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        "[build cache] candidate repositories: custom/only",
      );
    });
  });
  it("releases its lease when the process exits", async () => {
    // The hook registers once per module load, so load a fresh copy.
    const once = jest.spyOn(process, "once").mockImplementation(() => process);
    let fresh!: typeof import("./fetch");
    jest.isolateModules(() => {
      fresh = require("./fetch");
    });
    try {
      const entry = dirname(seedCi("x86_64"));
      const lease = join(entry, `.pid-${process.pid}`);
      expect(
        (await fresh.fetchVariant(apkVariant, hash, deps)).path,
      ).not.toBeNull();
      expect(existsSync(lease)).toBe(true);
      const onExit = once.mock.calls.find(
        ([event]) => String(event) === "exit",
      )?.[1];
      (onExit as () => void)();
      expect(existsSync(lease)).toBe(false);
    } finally {
      once.mockRestore();
    }
  });
  it("keeps releasing leases at exit when one removal fails", async () => {
    const once = jest.spyOn(process, "once").mockImplementation(() => process);
    let fresh!: typeof import("./fetch");
    jest.isolateModules(() => {
      fresh = require("./fetch");
    });
    try {
      const first = dirname(seedCi("x86_64"));
      const otherHash = "c".repeat(40);
      const second = join(
        deps.cacheDir!,
        `streamyfin_streamyfin--${artifactName(apkVariant, otherHash)}`,
      );
      fs.cpSync(first, second, { recursive: true });
      await fresh.fetchVariant(apkVariant, hash, deps);
      await fresh.fetchVariant(apkVariant, otherHash, deps);
      const onExit = once.mock.calls.find(
        ([event]) => String(event) === "exit",
      )?.[1];
      const remove = jest.spyOn(fs, "rmSync").mockImplementationOnce(() => {
        throw new Error("EBUSY");
      });
      try {
        expect(() => (onExit as () => void)()).not.toThrow();
      } finally {
        remove.mockRestore();
      }
      const left = [first, second].filter((entry) =>
        existsSync(join(entry, `.pid-${process.pid}`)),
      );
      expect(left).toHaveLength(1);
    } finally {
      once.mockRestore();
    }
  });
  it("drops a lease it just took when the entry turns out to be retired", async () => {
    const entry = dirname(seedCi("x86_64"));
    const lease = join(entry, `.pid-${process.pid}`);
    const read = fs.readdirSync;
    const scan = jest
      .spyOn(fs, "readdirSync")
      .mockImplementation((path, opts) => {
        if (path === entry && existsSync(lease))
          writeFileSync(join(entry, `.retire-${process.pid}-x`), "");
        return read(path, opts);
      });
    try {
      const result = await fetchVariant(apkVariant, hash, deps);
      expect(result.path).toBeNull();
      expect(existsSync(lease)).toBe(false);
    } finally {
      scan.mockRestore();
    }
  });
  it.each(["distinct", "reused"])(
    "misses when a replacement has a %s directory identity and lacks the reader lease",
    async (identity) => {
      const entry = dirname(seedCi("x86_64"));
      const lease = join(entry, `.pid-${process.pid}`);
      const retired = join(dir, "retired");
      const replacement = join(dir, "replacement");
      fs.cpSync(entry, replacement, { recursive: true });
      const original = fs.lstatSync(entry);
      const stat = jest.spyOn(fs, "lstatSync");
      const read = fs.readdirSync;
      const scan = jest
        .spyOn(fs, "readdirSync")
        .mockImplementation((path, opts) => {
          if (path === entry && existsSync(lease) && existsSync(replacement)) {
            fs.renameSync(entry, retired);
            fs.renameSync(replacement, entry);
            if (identity === "reused") stat.mockReturnValueOnce(original);
          }
          return read(path, opts);
        });
      try {
        const result = await fetchVariant(apkVariant, hash, deps);
        expect(existsSync(join(retired, `.pid-${process.pid}`))).toBe(true);
        expect(existsSync(lease)).toBe(false);
        expect(result.path).toBeNull();
      } finally {
        scan.mockRestore();
        stat.mockRestore();
      }
    },
  );
  it("ignores a legacy locally compiled APK even when its fingerprint and ABI match", async () => {
    const legacy = join(
      deps.cacheDir!,
      `streamyfin_streamyfin--${apkVariant.id}-${apkVariant.recipe}-${hash}--x86_64`,
    );
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, ".streamyfin-cache-entry"), "");
    writeFileSync(join(legacy, "Streamyfin.apk"), "x86_64");
    expect((await fetchVariant(apkVariant, hash, deps)).path).toBeNull();
  });
  it("requests the github.com credential even when GH_HOST selects another host", async () => {
    const env = { GH_HOST: "git.example.com" };
    const run = jest.fn(() => ({ status: 1, stdout: "", stderr: "" }));
    const result = await fetchVariant(apkVariant, hash, { ...deps, env, run });
    expect(run).toHaveBeenCalledWith(
      "gh",
      ["auth", "token", "--hostname", "github.com"],
      { env, timeout: GH_TOKEN_TIMEOUT_MS },
    );
    expect(result.path).toBeNull();
  });
  it("refreshes the last-used marker on a compatible disk hit", async () => {
    const apk = seedCi("x86_64");
    const marker = join(dirname(apk), CACHE_ENTRY_MARKER);
    utimesSync(marker, 1, 1);
    const hitTime = 1_700_000_000_000;

    const result = await fetchVariant(apkVariant, hash, {
      ...deps,
      now: () => hitTime,
    });
    expect(result.path).toBe(apk);
    expect(fs.statSync(marker).mtimeMs).toBe(hitTime);
  });
  it("serves a compatible CI APK offline only for its repository and actual slices", async () => {
    const saved = seedCi("arm64-v8a x86_64");
    expect((await fetchVariant(apkVariant, hash, deps)).path).toBe(saved);
    expect(
      (
        await fetchVariant(apkVariant, hash, {
          ...deps,
          required: ["armeabi-v7a"],
        })
      ).path,
    ).toBeNull();
    expect(
      (
        await fetchVariant(apkVariant, hash, {
          ...deps,
          env: { STREAMYFIN_BUILD_CACHE_REPO: "example/fork" },
        })
      ).path,
    ).toBeNull();
  });
  it("preserves a disk build if the inspection tool is unavailable", async () => {
    const path = seedCi("x86_64");
    const unavailable = {
      ...deps,
      inspect: () => {
        throw new InspectionUnavailable("apksigner missing");
      },
    };
    expect((await fetchVariant(apkVariant, hash, unavailable)).path).toBeNull();
    expect((await fetchVariant(apkVariant, hash, deps)).path).toBe(path);
  });
  it("quarantines an invalid CI binary before falling back", async () => {
    const broken = seedCi("");
    expect((await fetchVariant(apkVariant, hash, deps)).path).toBeNull();
    expect(existsSync(broken)).toBe(false);
  });
  it("requires a valid repository and both numeric provenance fields before downloading", async () => {
    const http = jest.fn(async () =>
      Response.json({
        total_count: 1,
        artifacts: [
          { id: 1, name: artifactName(apkVariant, hash), expired: false },
        ],
      }),
    );
    deps.env = {
      GITHUB_TOKEN: "token",
      STREAMYFIN_BUILD_CACHE_REPO: "../invalid",
    };
    expect(
      (await fetchVariant(apkVariant, hash, { ...deps, fetch: http })).reason,
    ).toMatch(/repository/);
    expect(http).not.toHaveBeenCalled();
    deps.env = { GITHUB_TOKEN: "token" };
    expect(
      (
        await fetchVariant(apkVariant, hash, {
          ...deps,
          repositoryId: 2,
          fetch: http,
        })
      ).path,
    ).toBeNull();
    expect(http).toHaveBeenCalledTimes(1);
  });
  it("downloads an exact-name artifact over HTTPS without forwarding credentials, then serves it offline", async () => {
    const JSZip = require("jszip");
    const archive = new JSZip();
    archive.file("app.apk", "x86_64");
    const bytes = await archive.generateAsync({ type: "nodebuffer" });
    const requests: Array<[string, RequestInit | undefined]> = [];
    const http: FetchLike = async (url, init) => {
      requests.push([url, init]);
      if (url.includes("?name="))
        return Response.json({
          total_count: 1,
          artifacts: [
            {
              id: 42,
              name: artifactName(apkVariant, hash),
              expired: false,
              created_at: "2026-01-01",
              workflow_run: { repository_id: 1, head_repository_id: 1 },
            },
          ],
        });
      if (url.endsWith("/zip"))
        return new Response(null, {
          status: 302,
          headers: {
            location: "https://storage.example.com/file?signature=private",
          },
        });
      return new Response(bytes);
    };
    const online = {
      ...deps,
      repositoryId: 1,
      env: { GITHUB_TOKEN: "secret" },
      fetch: http,
    };
    const [one, two] = await Promise.all([
      fetchVariant(apkVariant, hash, online),
      fetchVariant(apkVariant, hash, online),
    ]);
    expect(one.reason).toBeUndefined();
    expect(two).toEqual(one);
    expect(
      requests.find(([url]) => url.startsWith("https://storage"))?.[1]?.headers,
    ).toBeUndefined();
    expect(await fetchVariant(apkVariant, hash, deps)).toEqual(one);
    writeFileSync(one.path!, "");
    expect((await fetchVariant(apkVariant, hash, deps)).path).toBeNull();
  });
  it.each([true, false])(
    "tries older artifacts within the retry budget (compatible third artifact: %s)",
    async (compatibleThird) => {
      const JSZip = require("jszip");
      const archive = new JSZip();
      archive.file("app.apk", "x86_64");
      const compatible = await archive.generateAsync({ type: "nodebuffer" });
      const incompatible = await new JSZip()
        .file("app.apk", "arm64-v8a")
        .generateAsync({ type: "nodebuffer" });
      const downloads: number[] = [];
      const http: FetchLike = async (url) => {
        if (url.includes("?name=")) {
          const artifacts = [1, 4, 5, 2, 3].map((id) => ({
            id,
            name: artifactName(apkVariant, hash),
            expired: false,
            created_at: `2026-01-0${id}`,
            workflow_run: {
              id,
              repository_id: 1,
              head_repository_id: id === 5 ? 2 : 1,
            },
          }));
          return Response.json({ total_count: artifacts.length, artifacts });
        }
        const id = Number(url.split("/").at(-2));
        downloads.push(id);
        if (id === 4) return new Response("broken ZIP");
        if (id === 3 || (id === 2 && !compatibleThird))
          return new Response(incompatible);
        return new Response(compatible);
      };

      const result = await fetchVariant(apkVariant, hash, {
        ...deps,
        repositoryId: 1,
        env: { GITHUB_TOKEN: "token" },
        fetch: http,
      });

      expect(downloads).toEqual([4, 3, 2]);
      if (compatibleThird) {
        expect(readFileSync(result.path!, "utf8")).toBe("x86_64");
      } else {
        expect(result.path).toBeNull();
      }
      expect(readdirSync(deps.cacheDir!)).not.toContainEqual(
        expect.stringMatching(/^\.tmp-download-/),
      );
    },
  );
  it("explains a download denied to the gh credential without exposing it", async () => {
    const secret = "sample-cli-credential";
    const lines: string[] = [];
    const http = jest
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          total_count: 1,
          artifacts: [
            {
              id: 7,
              name: artifactName(apkVariant, hash),
              expired: false,
              created_at: "2026-11-20",
              workflow_run: { id: 42, repository_id: 1, head_repository_id: 1 },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { message: `Bad credentials: ${secret}` },
          { status: 401 },
        ),
      );
    const result = await fetchVariant(apkVariant, hash, {
      ...deps,
      repositoryId: 1,
      fetch: http,
      run: () => ({ status: 0, stdout: secret, stderr: "" }),
      log: (line) => lines.push(line),
    });
    expect(result.reason).toBe(
      "streamyfin/streamyfin: Token invalid or expired. Refresh the credential.",
    );
    expect(lines).toContain(
      "[build cache] checking GitHub streamyfin/streamyfin (token source: gh auth token)",
    );
    expect(lines).toContain(
      "[build cache] GitHub 401 /repos/streamyfin/streamyfin/actions/artifacts/7/zip: Bad credentials: [redacted]",
    );
    expect(lines.join("\n")).not.toContain(secret);
  });
  it("redacts auth and signed queries from errors and debug stacks", async () => {
    let log = "";
    const r = await fetchVariant(apkVariant, hash, {
      ...deps,
      env: { GITHUB_TOKEN: "secret", STREAMYFIN_BUILD_CACHE_DEBUG: "1" },
      stderr: (s) => {
        log += s;
      },
      fetch: async () => {
        throw new Error("secret https://example.com/a?q=private");
      },
    });
    expect(r.path).toBeNull();
    expect(r.reason + log).not.toMatch(/secret|private/);
    expect(log).toContain("[redacted]");
  });
  it.each(["insecure redirect", "oversized response"])(
    "rejects an %s before staging the download",
    async (kind) => {
      const fetch = jest.fn(async (url: string) => {
        if (url.includes("?name="))
          return Response.json({
            total_count: 1,
            artifacts: [
              {
                id: 42,
                name: artifactName(apkVariant, hash),
                expired: false,
                created_at: "2026-01-01",
                workflow_run: { repository_id: 1, head_repository_id: 1 },
              },
            ],
          });
        return kind === "insecure redirect"
          ? new Response(null, {
              status: 302,
              headers: { Location: "http://storage.example.com/file" },
            })
          : new Response("data", {
              headers: { "Content-Length": String(MAX_DOWNLOAD_BYTES + 1) },
            });
      });
      const r = await fetchVariant(apkVariant, hash, {
        ...deps,
        repositoryId: 1,
        env: { GITHUB_TOKEN: "token" },
        fetch,
      });
      expect(r.path).toBeNull();
      expect(r.reason).toMatch(
        kind === "insecure redirect" ? /redirect/ : /download rejected/,
      );
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(readdirSync(deps.cacheDir!)).toEqual([]);
    },
  );
});
