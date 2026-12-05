/**
 * Downloads, verifies, caches, and prunes native build artifacts from GitHub
 * Actions for local developer and e2e runs.
 */
import { randomUUID } from "node:crypto";
import {
  cpSync,
  createWriteStream,
  type Dirent,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  type Stats,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir as osHomedir, platform as osPlatform } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  CACHE_TTL_MS,
  DEFAULT_MAX_CACHE_GB,
  DOWNLOAD_TIMEOUT_MS,
  MAX_DOWNLOAD_BYTES,
  MAX_REDIRECTS,
  TEMP_ENTRY_TTL_MS,
} from "../../constants/BuildCache";
import { byteLimit, extractArtifact, validateTree } from "./archive";
import {
  type FetchLike,
  githubHeaders,
  githubJson,
  listArtifacts,
} from "./github";
import { pickSource } from "./pick";
import {
  type BinaryResult,
  defaultRun,
  type RunProcess,
  redact,
} from "./process";
import { artifactName, type Variant } from "./variants";

export type { FetchLike } from "./github";

const DEFAULT_REPO = "streamyfin/streamyfin";
const CACHE_ENTRY_MARKER = ".streamyfin-cache-entry";

const BYTES_PER_GB = 1024 * 1024 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class InspectionUnavailable extends Error {}

export interface FetchDeps {
  cacheDir?: string;
  env?: Record<string, string | undefined>;
  fetch?: FetchLike;
  homedir?: () => string;
  now?: () => number;
  platform?: () => NodeJS.Platform;
  repositoryId?: number;
  inspect: (path: string) => string[];
  required: string[];
  localOnly?: boolean;
  run?: RunProcess;
  stderr?: (message: string) => void;
}

export interface PruneSkippedEntry {
  name: string;
  code: string;
}

export interface PruneResult {
  removed: string[];
  remainingBytes: number;
  freedBytes: number;
  skipped: PruneSkippedEntry[];
}

const errorCode = (error: unknown): string | undefined => {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    return (error as { code: string }).code;
  }
  return undefined;
};

const safeRm = (target: string) => {
  try {
    rmSync(target, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup; prune() reaps leaked .tmp-*/.trash-* entries later.
  }
};

/** Resolves the native build cache directory for the current platform. */
export const resolveCacheDir = (deps: Partial<FetchDeps> = {}): string => {
  if (deps.cacheDir) return deps.cacheDir;
  const env = deps.env ?? process.env;
  const override = env.STREAMYFIN_BUILD_CACHE_DIR?.trim();
  if (override) return override;

  const home = (deps.homedir ?? osHomedir)();
  const platform = (deps.platform ?? osPlatform)();
  if (platform === "darwin") {
    return join(home, "Library", "Caches", "streamyfin-native");
  }
  const xdg = env.XDG_CACHE_HOME?.trim() || join(home, ".cache");
  return join(xdg, "streamyfin-native");
};

const resolveToken = (
  env: Record<string, string | undefined>,
  run: RunProcess,
): string | null => {
  const envToken = env.GITHUB_TOKEN?.trim();
  if (envToken) return envToken;

  try {
    const gh = run("gh", ["auth", "token"], { env });
    if (gh.status === 0 && gh.stdout.trim().length > 0) {
      return gh.stdout.trim();
    }
  } catch {
    return null;
  }
  return null;
};

const touchEntry = (entryDir: string, nowMs: number) => {
  try {
    const seconds = nowMs / 1000;
    utimesSync(entryDir, seconds, seconds);
  } catch {
    // Best-effort: updating atime/mtime must not turn a cache hit into a miss.
  }
};

const directorySize = (dir: string): number => {
  let dirents: Dirent[];
  try {
    dirents = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") return 0;
    throw error;
  }

  let total = 0;
  for (const entry of dirents) {
    const fullPath = join(dir, entry.name);
    try {
      const stat = lstatSync(fullPath);
      total += stat.isDirectory() ? directorySize(fullPath) : stat.size;
    } catch (error) {
      if (errorCode(error) === "ENOENT") continue;
      throw error;
    }
  }
  return total;
};

const identity = (path: string) => {
  const stat = lstatSync(path);
  return `${stat.dev}:${stat.ino}`;
};
const liveLease = (name: string) =>
  name.startsWith(".pid-") && ownerAlive(Number(name.slice(5)));
const liveRetirement = (name: string) =>
  name.startsWith(".retire-") && ownerAlive(Number(name.split("-")[1]));

// Readers publish a PID before checking for retirement. Retiring processes
// announce themselves first, then check readers and competing retirees.
function retire(path: string, expected: string) {
  const marker = `.retire-${process.pid}-${randomUUID()}`;
  const claim = join(path, marker);
  writeFileSync(claim, "", { flag: "wx" });
  try {
    const names = readdirSync(path);
    if (
      identity(path) !== expected ||
      names.some(
        (name) => liveLease(name) || (name !== marker && liveRetirement(name)),
      )
    )
      return null;
    const trash = join(dirname(path), `.trash-${randomUUID()}`);
    renameSync(path, trash);
    rmSync(join(trash, marker), { force: true });
    return trash;
  } finally {
    rmSync(claim, { force: true });
  }
}

const removePruneEntry = (
  entryPath: string,
  entryName: string,
  expected: string,
  removed: string[],
  skipped: PruneSkippedEntry[],
): "removed" | "missing" | "failed" => {
  try {
    const trash = retire(entryPath, expected);
    if (!trash) return "failed";
    rmSync(trash, { recursive: true, force: true });
    removed.push(entryName);
    return "removed";
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT") return "missing";
    skipped.push({ name: entryName, code: code ?? "UNKNOWN" });
    return "failed";
  }
};

/**
 * Removes leaked `.tmp-*` / `.trash-*` directories older than 1 hour, removes
 * cache entries not accessed for 7 days, and evicts the least-recently-accessed
 * entries until total size fits `STREAMYFIN_BUILD_CACHE_MAX_GB`.
 */
export const prune = (deps: Partial<FetchDeps> = {}): PruneResult => {
  const cacheDir = resolveCacheDir(deps);
  if (!existsSync(cacheDir)) {
    return { removed: [], remainingBytes: 0, freedBytes: 0, skipped: [] };
  }

  let topLevelDirents: Dirent[];
  try {
    topLevelDirents = readdirSync(cacheDir, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return { removed: [], remainingBytes: 0, freedBytes: 0, skipped: [] };
    }
    throw error;
  }

  const env = deps.env ?? process.env;
  const nowMs = (deps.now ?? Date.now)();
  const rawMaxGb = env.STREAMYFIN_BUILD_CACHE_MAX_GB?.trim();
  const maxGbRaw = rawMaxGb ? Number(rawMaxGb) : Number.NaN;
  const maxGb =
    Number.isFinite(maxGbRaw) && maxGbRaw >= 0
      ? maxGbRaw
      : DEFAULT_MAX_CACHE_GB;
  const maxBytes = maxGb * BYTES_PER_GB;

  const removed: string[] = [];
  const skipped: PruneSkippedEntry[] = [];
  let freedBytes = 0;
  const entries: Array<{
    name: string;
    path: string;
    identity: string;
    atimeMs: number;
    size: number;
  }> = [];

  for (const dirent of topLevelDirents) {
    if (!dirent.isDirectory()) continue;
    const entryName = dirent.name;
    const entryPath = join(cacheDir, entryName);

    let stat: Stats;
    let size = 0;
    try {
      stat = statSync(entryPath);
      if (/^repack-[a-f0-9-]{36}$/.test(entryName)) {
        const pid = Number(readFileSync(join(entryPath, "owner.pid"), "utf8"));
        if (Number.isSafeInteger(pid) && pid > 0 && !ownerAlive(pid))
          safeRm(entryPath);
        continue;
      }
      if (!existsSync(join(entryPath, CACHE_ENTRY_MARKER))) continue;
      if (
        readdirSync(entryPath).some(
          (name) =>
            name.startsWith(".pid-") && ownerAlive(Number(name.slice(5))),
        )
      )
        continue;
      if (entryName.startsWith(".tmp-") || entryName.startsWith(".trash-")) {
        if (nowMs - stat.mtimeMs > TEMP_ENTRY_TTL_MS) {
          size = directorySize(entryPath);
          if (
            removePruneEntry(
              entryPath,
              entryName,
              `${stat.dev}:${stat.ino}`,
              removed,
              skipped,
            ) === "removed"
          ) {
            freedBytes += size;
          }
        }
        continue;
      }
      size = directorySize(entryPath);
    } catch (error) {
      const code = errorCode(error);
      if (code === "ENOENT") continue;
      skipped.push({ name: entryName, code: code ?? "UNKNOWN" });
      continue;
    }

    entries.push({
      name: entryName,
      path: entryPath,
      identity: `${stat.dev}:${stat.ino}`,
      atimeMs: stat.atimeMs,
      size,
    });
  }

  const live: typeof entries = [];
  let unremovableBytes = 0;

  for (const entry of entries) {
    if (nowMs - entry.atimeMs > CACHE_TTL_MS) {
      const outcome = removePruneEntry(
        entry.path,
        entry.name,
        entry.identity,
        removed,
        skipped,
      );
      if (outcome === "removed") {
        freedBytes += entry.size;
      } else if (outcome === "failed") {
        unremovableBytes += entry.size;
      }
    } else {
      live.push(entry);
    }
  }

  live.sort((a, b) => a.atimeMs - b.atimeMs);
  let remainingBytes =
    unremovableBytes + live.reduce((sum, entry) => sum + entry.size, 0);

  for (const entry of live) {
    if (remainingBytes <= maxBytes) break;
    const outcome = removePruneEntry(
      entry.path,
      entry.name,
      entry.identity,
      removed,
      skipped,
    );
    if (outcome !== "failed") {
      remainingBytes -= entry.size;
    }
    if (outcome === "removed") {
      freedBytes += entry.size;
    }
  }

  return { removed, remainingBytes, freedBytes, skipped };
};

const ownerAlive = (pid: number) => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) !== "ESRCH";
  }
};

function namespace(variant: Variant, hash: string, deps: FetchDeps) {
  const repo = (
    (deps.env ?? process.env).STREAMYFIN_BUILD_CACHE_REPO?.trim() ||
    DEFAULT_REPO
  ).toLowerCase();
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9._-]{1,100}$/.test(repo) ||
    /\/(?:\.|\.\.)$/.test(repo)
  )
    throw new Error("Invalid build cache repository");
  if (!/^[0-9a-f]{40}$/.test(hash)) throw new Error("Invalid fingerprint");
  const cache = resolve(resolveCacheDir(deps));
  const prefix = `${repo.replace("/", "_")}--`;
  return {
    repo,
    cache,
    ci: join(cache, prefix + artifactName(variant, hash)),
    local: join(cache, `${prefix + variant.id}-${variant.recipe}-${hash}--`),
  };
}

function slices(path: string, variant: Variant, deps: FetchDeps) {
  if (variant.kind === "app") validateTree(path, variant.config === "debug");
  else if (!lstatSync(path).isFile() || lstatSync(path).nlink !== 1)
    throw new Error("Expected a regular APK");
  const actual = [...new Set(deps.inspect(path))].sort();
  if (!actual.length || actual.some((abi) => !/^[a-zA-Z0-9_-]+$/.test(abi)))
    throw new Error("Invalid binary architecture");
  return actual;
}

const covers = (actual: string[], required: string[]) =>
  required.length > 0 && required.every((abi) => actual.includes(abi));

function cached(dir: string, variant: Variant, deps: FetchDeps) {
  if (
    !existsSync(dir) ||
    !lstatSync(dir).isDirectory() ||
    !existsSync(join(dir, CACHE_ENTRY_MARKER))
  )
    return null;
  const original = identity(dir);
  const binary = join(dir, `Streamyfin.${variant.kind}`);
  try {
    const actual = slices(binary, variant, deps);
    if (!covers(actual, deps.required)) return null;
  } catch (error) {
    if (
      error instanceof InspectionUnavailable ||
      ["EACCES", "EPERM"].includes(errorCode(error) ?? "")
    )
      return null;
    try {
      retire(dir, original);
    } catch {}
    return null;
  }
  try {
    writeFileSync(join(dir, `.pid-${process.pid}`), "");
    if (identity(dir) !== original || readdirSync(dir).some(liveRetirement))
      return null;
    touchEntry(dir, (deps.now ?? Date.now)());
    return binary;
  } catch {
    return null;
  }
}

function publish(
  dir: string,
  source: string,
  variant: Variant,
  deps: FetchDeps,
) {
  const existing = cached(dir, variant, deps);
  if (existing) return existing;
  const cache = resolveCacheDir(deps);
  mkdirSync(cache, { recursive: true });
  const staging = mkdtempSync(join(cache, ".tmp-publish-"));
  try {
    writeFileSync(join(staging, CACHE_ENTRY_MARKER), "");
    writeFileSync(join(staging, `.pid-${process.pid}`), "");
    const copy = join(staging, `Streamyfin.${variant.kind}`);
    cpSync(source, copy, {
      recursive: true,
      verbatimSymlinks: true,
      preserveTimestamps: true,
    });
    if (!covers(slices(copy, variant, deps), deps.required))
      throw new Error("Incompatible staged product");
    try {
      renameSync(staging, dir);
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(errorCode(error) ?? ""))
        throw error;
    }
    return cached(dir, variant, deps);
  } finally {
    safeRm(staging);
  }
}

export function storeLocal(
  variant: Variant,
  hash: string,
  path: string,
  deps: FetchDeps,
) {
  const { local } = namespace(variant, hash, deps);
  const actual = slices(path, variant, deps);
  if (!covers(actual, deps.required)) return null;
  const result = publish(local + actual.join("_"), path, variant, deps);
  if (result) pruneBestEffort(deps);
  return result;
}

const pruneBestEffort = (deps: FetchDeps) => {
  try {
    prune(deps);
  } catch {}
};

export async function fetchVariant(
  variant: Variant,
  hash: string,
  deps: FetchDeps,
): Promise<BinaryResult> {
  const env = deps.env ?? process.env;
  let token: string | null = null;
  try {
    const { repo, cache, ci, local } = namespace(variant, hash, deps);
    mkdirSync(cache, { recursive: true });
    const paths = deps.localOnly ? [] : [ci];
    for (const dir of readdirSync(cache))
      if (dir.startsWith(basename(local))) paths.push(join(cache, dir));
    for (const dir of paths) {
      const path = cached(dir, variant, deps);
      if (path) {
        pruneBestEffort(deps);
        return { path };
      }
    }
    if (deps.localOnly) throw new Error("No compatible local build");
    token = resolveToken(env, deps.run ?? defaultRun);
    if (!token)
      throw new Error(
        "No GitHub token (set GITHUB_TOKEN or run gh auth login)",
      );
    const http = deps.fetch ?? fetch;
    const api = `https://api.github.com/repos/${repo}`;
    const repositoryId =
      deps.repositoryId ??
      (await githubJson<{ id: number }>(api, token, http)).id;
    const name = artifactName(variant, hash);
    const picked = pickSource(
      await listArtifacts(repo, name, token, http),
      { repositoryId },
      "local",
    );
    if (!picked || !Number.isSafeInteger(picked.id))
      throw new Error("No matching GitHub artifact");
    let url = `${api}/actions/artifacts/${picked.id}/zip`;
    const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const res = await http(url, {
        signal,
        redirect: "manual",
        headers: redirects ? undefined : githubHeaders(token),
      });
      if (REDIRECT_STATUSES.has(res.status)) {
        await res.body?.cancel();
        const location = res.headers.get("Location");
        if (!location) throw new Error("Missing redirect location");
        const next = new URL(location, url);
        if (next.protocol !== "https:" || next.username || next.password)
          throw new Error("Invalid download redirect");
        url = next.href;
        continue;
      }
      if (
        !res.ok ||
        !res.body ||
        Number(res.headers.get("content-length")) > MAX_DOWNLOAD_BYTES
      ) {
        await res.body?.cancel();
        throw new Error(`Artifact download rejected (${res.status})`);
      }
      const temp = mkdtempSync(join(cache, ".tmp-download-"));
      try {
        writeFileSync(join(temp, CACHE_ENTRY_MARKER), "");
        writeFileSync(join(temp, `.pid-${process.pid}`), "");
        const zip = join(temp, "artifact.zip");
        await pipeline(
          Readable.fromWeb(
            res.body as unknown as Parameters<typeof Readable.fromWeb>[0],
          ),
          byteLimit(MAX_DOWNLOAD_BYTES),
          createWriteStream(zip),
          { signal },
        );
        const product = await extractArtifact(zip, temp, variant.kind);
        const path = publish(ci, product, variant, deps);
        if (!path) throw new Error("No compatible cached artifact");
        pruneBestEffort(deps);
        return { path };
      } finally {
        safeRm(temp);
      }
    }
    throw new Error("Too many artifact redirects");
  } catch (error) {
    const reason = redact(
      error instanceof Error ? error.message : String(error),
      env,
      token ?? undefined,
    );
    if (env.STREAMYFIN_BUILD_CACHE_DEBUG === "1" && deps.stderr)
      deps.stderr(
        redact(String((error as Error).stack), env, token ?? undefined),
      );
    return { path: null, reason };
  }
}
