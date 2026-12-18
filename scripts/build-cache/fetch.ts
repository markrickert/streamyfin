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
  lutimesSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  type Stats,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir as osHomedir, platform as osPlatform } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  CACHE_ENTRY_MARKER,
  CACHE_TTL_MS,
  DEFAULT_MAX_CACHE_GB,
  DEFAULT_REPO,
  DOWNLOAD_TIMEOUT_MS,
  GH_TOKEN_TIMEOUT_MS,
  MAX_ARTIFACT_ATTEMPTS_PER_REPO,
  MAX_DOWNLOAD_BYTES,
  MAX_REDIRECTS,
  TEMP_ENTRY_TTL_MS,
} from "../../constants/BuildCache";
import { byteLimit, extractArtifact, validateTree } from "./archive";
import {
  type FetchLike,
  GitHubHttpError,
  githubHeaders,
  githubJson,
  httpError,
  LOGIN_HINT,
  listArtifacts,
  type TokenSource,
} from "./github";
import { type Artifact, localSources } from "./pick";
import {
  type BinaryResult,
  defaultRun,
  errorMessage,
  type RunProcess,
  redact,
  repoRoot,
} from "./process";
import {
  cacheLogger,
  downloadProgress,
  formatBytes,
  type Report,
} from "./report";
import { type RepositoryCandidate, repositoryCandidates } from "./repositories";
import { artifactName, type Variant } from "./variants";

export type { FetchLike } from "./github";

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
  projectRoot?: string;
  repositoryId?: number;
  inspect: (path: string) => string[];
  required: string[];
  run?: RunProcess;
  log?: Report;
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
    typeof error.code === "string"
  ) {
    return error.code;
  }
  return undefined;
};

// Prune only reaps directories that carry the ownership marker, so an
// interrupted removal must never delete it before the rest of the entry.
const rmEntry = (target: string) => {
  for (const name of readdirSync(target))
    if (name !== CACHE_ENTRY_MARKER)
      rmSync(join(target, name), { recursive: true, force: true });
  rmSync(target, { recursive: true, force: true });
};

const safeRm = (target: string) => {
  try {
    rmEntry(target);
  } catch {
    // Best-effort cleanup; prune() reaps leaked .tmp-*/.trash-* entries later.
  }
};

/** Resolves the native build cache directory for the current platform. */
export const resolveCacheDir = (deps: Partial<FetchDeps> = {}): string => {
  const env = deps.env ?? process.env;
  const override = deps.cacheDir || env.STREAMYFIN_BUILD_CACHE_DIR?.trim();
  if (override) return resolve(override);

  const home = (deps.homedir ?? osHomedir)();
  const platform = (deps.platform ?? osPlatform)();
  if (platform === "darwin") {
    return resolve(home, "Library", "Caches", "streamyfin-native");
  }
  const xdg = env.XDG_CACHE_HOME?.trim() || join(home, ".cache");
  return resolve(xdg, "streamyfin-native");
};

const resolveToken = (
  env: Record<string, string | undefined>,
  run: RunProcess,
): { token: string | null; source: TokenSource } => {
  const envToken = env.GITHUB_TOKEN?.trim();
  if (envToken) return { token: envToken, source: "GITHUB_TOKEN env" };

  try {
    const gh = run("gh", ["auth", "token", "--hostname", "github.com"], {
      env,
      timeout: GH_TOKEN_TIMEOUT_MS,
    });
    const token = gh.stdout.trim();
    if (gh.status === 0 && token) return { token, source: "gh auth token" };
  } catch {}
  return { token: null, source: "none" };
};

const touchEntry = (entryDir: string, nowMs: number) => {
  try {
    const seconds = nowMs / 1000;
    lutimesSync(join(entryDir, CACHE_ENTRY_MARKER), seconds, seconds);
  } catch {
    // A valid hit remains usable when its last-used timestamp cannot be saved.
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

// A lease names its owner by PID. One left behind pins its entry while a later
// process reuses that PID, so a process releases its leases when it exits.
const heldLeases = new Set<string>();
let exitHookInstalled = false;
const holdLease = (lease: string) => {
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.once("exit", () => {
      for (const held of heldLeases) {
        try {
          rmSync(held, { force: true });
        } catch {}
      }
    });
  }
  heldLeases.add(lease);
};
// A lease that cannot be removed stays held, so the exit hook retries it.
const dropLease = (lease: string) => {
  try {
    rmSync(lease, { force: true });
    heldLeases.delete(lease);
  } catch {}
};

const statIdentity = (stat: Stats) => `${stat.dev}:${stat.ino}`;
const identity = (path: string) => statIdentity(lstatSync(path));
const readLastUsedMs = (entryPath: string) =>
  lstatSync(join(entryPath, CACHE_ENTRY_MARKER)).mtimeMs;
const liveLease = (name: string) =>
  name.startsWith(".pid-") && ownerAlive(Number(name.slice(5)));
const liveRetirement = (name: string) =>
  name.startsWith(".retire-") && ownerAlive(Number(name.split("-")[1]));
const recentlyUsed = Symbol("recently used");

// Readers publish a PID before checking for retirement. Retiring processes
// announce themselves first, then check readers and competing retirees.
function retire(
  path: string,
  expected: string,
  keepIfFresh?: () => boolean,
): string | typeof recentlyUsed | null {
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
    // An Expo run can refresh the marker and release its lease before this check.
    if (keepIfFresh?.()) return recentlyUsed;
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
  keepIfFresh?: () => boolean,
): "removed" | "missing" | "failed" | "kept" => {
  try {
    const trash = retire(entryPath, expected, keepIfFresh);
    if (trash === recentlyUsed) return "kept";
    if (!trash) return "failed";
    rmEntry(trash);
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
  const empty = (): PruneResult => ({
    removed: [],
    remainingBytes: 0,
    freedBytes: 0,
    skipped: [],
  });
  if (!existsSync(cacheDir)) return empty();

  let topLevelDirents: Dirent[];
  try {
    topLevelDirents = readdirSync(cacheDir, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") return empty();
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
  let unremovableBytes = 0;
  const entries: Array<{
    name: string;
    path: string;
    identity: string;
    lastUsedMs: number;
    size: number;
  }> = [];

  for (const dirent of topLevelDirents) {
    if (!dirent.isDirectory()) continue;
    const entryName = dirent.name;
    const entryPath = join(cacheDir, entryName);

    let stat: Stats;
    let lastUsedMs: number;
    let size = 0;
    try {
      stat = statSync(entryPath);
      const marker = join(entryPath, CACHE_ENTRY_MARKER);
      if (!existsSync(marker)) continue;
      const temporary =
        entryName.startsWith(".tmp-") || entryName.startsWith(".trash-");
      // A crash leaves its lease behind; the owner is gone, so drop it.
      for (const name of readdirSync(entryPath))
        if (name.startsWith(".pid-") && !liveLease(name))
          rmSync(join(entryPath, name), { force: true });
      if (readdirSync(entryPath).some(liveLease)) {
        if (!temporary) unremovableBytes += directorySize(entryPath);
        continue;
      }
      if (temporary) {
        if (nowMs - stat.mtimeMs > TEMP_ENTRY_TTL_MS) {
          size = directorySize(entryPath);
          if (
            removePruneEntry(
              entryPath,
              entryName,
              statIdentity(stat),
              removed,
              skipped,
            ) === "removed"
          ) {
            freedBytes += size;
          }
        }
        continue;
      }
      // Directory scans can advance atime. Only a cache hit should renew an entry.
      lastUsedMs = readLastUsedMs(entryPath);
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
      identity: statIdentity(stat),
      lastUsedMs,
      size,
    });
  }

  const live: typeof entries = [];

  for (const entry of entries) {
    if (nowMs - entry.lastUsedMs > CACHE_TTL_MS) {
      const outcome = removePruneEntry(
        entry.path,
        entry.name,
        entry.identity,
        removed,
        skipped,
        () => {
          entry.lastUsedMs = readLastUsedMs(entry.path);
          return nowMs - entry.lastUsedMs <= CACHE_TTL_MS;
        },
      );
      if (outcome === "removed") {
        freedBytes += entry.size;
      } else if (outcome === "kept") {
        live.push(entry);
      } else if (outcome === "failed") {
        unremovableBytes += entry.size;
      }
    } else {
      live.push(entry);
    }
  }

  live.sort((a, b) => a.lastUsedMs - b.lastUsedMs);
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

function slices(path: string, variant: Variant, deps: FetchDeps) {
  if (variant.kind === "app") validateTree(path, true);
  else {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1)
      throw new Error("Expected a regular APK");
  }
  const actual = [...new Set(deps.inspect(path))].sort();
  if (!actual.length || actual.some((abi) => !/^[a-zA-Z0-9_-]+$/.test(abi)))
    throw new Error("Invalid binary architecture");
  return actual;
}

const covers = (actual: string[], required: string[]) =>
  required.length > 0 && required.every((abi) => actual.includes(abi));

function cached(
  dir: string,
  variant: Variant,
  deps: FetchDeps,
  report: Report,
) {
  let original: string;
  try {
    const stat = lstatSync(dir);
    if (!stat.isDirectory()) return null;
    statSync(join(dir, CACHE_ENTRY_MARKER));
    original = statIdentity(stat);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
  const binary = join(dir, `Streamyfin.${variant.kind}`);
  try {
    const actual = slices(binary, variant, deps);
    if (!covers(actual, deps.required)) {
      report(
        `inspection failed: ABI ${actual.join(", ")} does not cover ${deps.required.join(", ")}`,
      );
      return null;
    }
    report(`inspection passed (ABI ${actual.join(", ")})`);
  } catch (error) {
    report(
      `inspection failed: ${errorMessage(error)}. Check the native inspection tools and CI binary.`,
    );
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
  const lease = join(dir, `.pid-${process.pid}`);
  // An earlier hit in this process may hold the same lease; a miss must keep it.
  const alreadyHeld = heldLeases.has(lease);
  try {
    writeFileSync(lease, "");
    holdLease(lease);
    if (
      readdirSync(dir).some(liveRetirement) ||
      identity(dir) !== original ||
      !existsSync(lease)
    ) {
      if (!alreadyHeld) dropLease(lease);
      return null;
    }
    touchEntry(dir, (deps.now ?? Date.now)());
    return binary;
  } catch {
    if (!alreadyHeld) dropLease(lease);
    return null;
  }
}

function publish(
  dir: string,
  source: string,
  variant: Variant,
  deps: FetchDeps,
  report: Report,
) {
  const existing = cached(dir, variant, deps, report);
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
    const actual = slices(copy, variant, deps);
    if (!covers(actual, deps.required))
      throw new Error(
        `Incompatible staged product: ABI ${actual.join(", ")} does not cover ${deps.required.join(", ")}`,
      );
    try {
      renameSync(staging, dir);
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(errorCode(error) ?? ""))
        throw error;
    }
    return cached(dir, variant, deps, report);
  } finally {
    safeRm(staging);
  }
}

const pruneBestEffort = (deps: FetchDeps, report: Report) => {
  report("pruning disk cache");
  try {
    const result = prune(deps);
    report(
      `pruned ${result.removed.length} entries (${formatBytes(result.freedBytes)} freed, ${result.skipped.length} skipped)`,
    );
  } catch (error) {
    report(`pruning skipped: ${errorMessage(error)}`);
  }
};

export async function fetchVariant(
  variant: Variant,
  hash: string,
  deps: FetchDeps,
): Promise<BinaryResult> {
  const env = deps.env ?? process.env;
  const run = deps.run ?? defaultRun;
  const report = cacheLogger(deps.log, env);
  try {
    if (!/^[0-9a-f]{40}$/.test(hash)) throw new Error("Invalid fingerprint");
    const cache = resolveCacheDir(deps);
    const name = artifactName(variant, hash);
    const candidates = repositoryCandidates(
      env,
      run,
      deps.projectRoot ?? repoRoot(),
      report,
    ).map((candidate) => ({
      ...candidate,
      ci: join(cache, `${candidate.repo.replace("/", "_")}--${name}`),
    }));
    const names = candidates.map((candidate) => candidate.repo).join(", ");
    report(`candidate repositories: ${names}`);
    report(`checking disk cache ${cache}`);
    mkdirSync(cache, { recursive: true });
    // A previously inspected download must remain usable without GitHub.
    for (const { repo, ci } of candidates) {
      const path = cached(ci, variant, deps, report);
      if (path) {
        report(`disk cache hit from ${repo}`);
        pruneBestEffort(deps, report);
        return { path };
      }
    }
    report("disk cache miss");
    const { token, source } = resolveToken(env, run);
    if (!token) {
      report(`skipping GitHub ${names} (token source: none)`);
      return {
        path: null,
        reason: `No GitHub token (token source: none). ${LOGIN_HINT}`,
      };
    }
    const remoteReport = cacheLogger(deps.log, env, token);
    const outcomes: string[] = [];
    for (const candidate of candidates) {
      const result = await fetchRepository(
        candidate,
        variant,
        name,
        deps,
        token,
        source,
        remoteReport,
      );
      if (result.path !== null) return result;
      const outcome = `${candidate.repo}: ${result.reason}`;
      remoteReport(outcome);
      outcomes.push(outcome);
    }
    return { path: null, reason: outcomes.join(" ") };
  } catch (error) {
    return {
      path: null,
      reason: failureReason(
        error,
        "Check the cache directory and fingerprint.",
        deps,
        report,
      ),
    };
  }
}

async function fetchRepository(
  { repo, remote, ci }: RepositoryCandidate & { ci: string },
  variant: Variant,
  name: string,
  deps: FetchDeps,
  token: string,
  source: TokenSource,
  report: Report,
): Promise<BinaryResult> {
  let hint = "Check the connection to GitHub and retry.";
  let verifyingFork = Boolean(remote);
  const http = deps.fetch ?? fetch;
  const api = `https://api.github.com/repos/${repo}`;
  try {
    report(`checking GitHub ${repo} (token source: ${source})`);
    let repositoryId = deps.repositoryId;
    if (remote || repositoryId === undefined) {
      const metadata = await githubJson<{
        id: number;
        fork?: boolean;
        parent?: { full_name: string };
      }>(api, token, http, source);
      if (remote) {
        if (
          metadata.fork !== true ||
          metadata.parent?.full_name?.toLowerCase() !== DEFAULT_REPO
        )
          return {
            path: null,
            reason: `skipping remote ${remote}: not a fork of ${DEFAULT_REPO}`,
          };
        report(`detected fork ${repo} (remote ${remote})`);
        verifyingFork = false;
      }
      repositoryId = metadata.id;
    }
    report("searching GitHub for matching artifacts");
    const candidates = localSources(
      await listArtifacts(repo, name, token, http, source),
      { repositoryId },
      (artifact, reason) =>
        report(`rejected artifact ${artifact.id}: ${reason}`),
    ).slice(0, MAX_ARTIFACT_ATTEMPTS_PER_REPO);
    if (!candidates.length) {
      report(
        `No artifact matched ${name}. Run CI for this fingerprint and retry after it publishes the artifact.`,
      );
      return { path: null, reason: "No matching GitHub artifact." };
    }

    const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
    const reasons: string[] = [];
    for (const artifact of candidates) {
      try {
        return await downloadArtifact(artifact, signal);
      } catch (error) {
        const reason = failureReason(error, hint, deps, report, token);
        report(`could not use artifact ${artifact.id}: ${reason}`);
        reasons.push(reason);
        if (signal.aborted || error instanceof InspectionUnavailable) break;
      }
    }
    return { path: null, reason: [...new Set(reasons)].join(" ") };
  } catch (error) {
    const reason = failureReason(error, hint, deps, report, token);
    return {
      path: null,
      reason: verifyingFork
        ? `skipping remote ${remote}: lookup failed. ${reason}`
        : reason,
    };
  }

  async function downloadArtifact(picked: Artifact, signal: AbortSignal) {
    hint = "Retry the artifact download or rerun CI to publish a fresh copy.";
    if (!Number.isSafeInteger(picked.id)) {
      throw new Error(`Invalid artifact ID for ${name}.`);
    }
    report(
      `picked ${picked.name} (run ${picked.workflow_run.id}, created ${picked.created_at}, ${picked.size_in_bytes === undefined ? "unknown size" : formatBytes(picked.size_in_bytes)})`,
    );
    report(`downloading artifact ${picked.id}`);
    let url = `${api}/actions/artifacts/${picked.id}/zip`;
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
      if (!res.ok) throw await httpError(res, url, token, source);
      if (
        !res.body ||
        Number(res.headers.get("content-length")) > MAX_DOWNLOAD_BYTES
      ) {
        await res.body?.cancel();
        throw new Error(
          res.body
            ? "Artifact download rejected: exceeds size limit."
            : "Artifact download rejected: empty response.",
        );
      }
      const temp = mkdtempSync(join(dirname(ci), ".tmp-download-"));
      try {
        writeFileSync(join(temp, CACHE_ENTRY_MARKER), "");
        writeFileSync(join(temp, `.pid-${process.pid}`), "");
        const zip = join(temp, "artifact.zip");
        const total =
          Number(res.headers.get("content-length")) ||
          picked.size_in_bytes ||
          0;
        const progress = downloadProgress(total, report, deps.now);
        await pipeline(
          Readable.fromWeb(
            res.body as unknown as Parameters<typeof Readable.fromWeb>[0],
          ),
          byteLimit(MAX_DOWNLOAD_BYTES, progress.update),
          createWriteStream(zip),
          { signal },
        );
        progress.finish();
        hint = "Rerun CI to publish a fresh artifact.";
        report(`extracting ${variant.kind.toUpperCase()}`);
        const product = await extractArtifact(zip, temp, variant.kind);
        report(`extracted ${basename(product)}, inspecting product`);
        hint = "Check the inspection tools, device ABI and CI binary.";
        const path = publish(ci, product, variant, deps, report);
        if (!path) throw new Error("No compatible cached artifact");
        report(`GitHub cache hit from ${repo}`);
        pruneBestEffort(deps, report);
        return { path };
      } finally {
        safeRm(temp);
      }
    }
    throw new Error("Too many artifact redirects");
  }
}

function failureReason(
  error: unknown,
  hint: string,
  deps: FetchDeps,
  report: Report,
  token?: string,
) {
  const env = deps.env ?? process.env;
  if (error instanceof GitHubHttpError) {
    report(error.summary);
    report(error.details);
  }
  const detail = errorMessage(error);
  const reason = redact(
    error instanceof GitHubHttpError ? error.hint : `${detail} ${hint}`,
    env,
    token,
  );
  if (env.STREAMYFIN_BUILD_CACHE_DEBUG === "1" && deps.stderr)
    deps.stderr(redact(String((error as Error).stack), env, token));
  return reason.replace(/\s+/g, " ").trim();
}
