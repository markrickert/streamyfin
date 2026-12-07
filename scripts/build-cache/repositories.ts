import {
  DEFAULT_REPO,
  GIT_REMOTE_TIMEOUT_MS,
} from "../../constants/BuildCache";
import { childEnvironment, type RunProcess } from "./process";
import type { Report } from "./report";

export interface RepositoryCandidate {
  repo: string;
  remote?: string;
}

const validRepo = (repo: string) =>
  /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9._-]{1,100}$/.test(repo) &&
  !/\/(?:\.|\.\.)$/.test(repo);

export function repositoryCandidates(
  env: Record<string, string | undefined>,
  run: RunProcess,
  cwd: string,
  report: Report,
): RepositoryCandidate[] {
  const override = env.STREAMYFIN_BUILD_CACHE_REPO?.trim().toLowerCase();
  if (override) {
    if (!validRepo(override))
      throw new Error(
        "Invalid build cache repository. Set STREAMYFIN_BUILD_CACHE_REPO to owner/repo.",
      );
    return [{ repo: override }];
  }
  const candidates: RepositoryCandidate[] = [{ repo: DEFAULT_REPO }];
  let output: string;
  try {
    const result = run("git", ["remote", "-v"], {
      cwd,
      env: childEnvironment(env),
      timeout: GIT_REMOTE_TIMEOUT_MS,
    });
    if (result.status !== 0) throw new Error();
    output = result.stdout;
  } catch {
    report("skipping remote discovery: git remote -v failed");
    return candidates;
  }

  const remotes = Array.from(
    output.matchAll(/^(\S+)[ \t]+(\S+)[ \t]+\((?:fetch|push)\)/gm),
  );
  remotes.sort(
    ([, a], [, b]) =>
      Number(b === "origin") - Number(a === "origin") || a.localeCompare(b),
  );
  const seen = new Set([DEFAULT_REPO]);
  const skipped = new Set<string>();
  for (const [, remote, url] of remotes) {
    const path =
      /^(?:git@(?:ssh\.)?github\.com:|ssh:\/\/git@(?:ssh\.)?github\.com(?::(?:22|443))?\/|https:\/\/(?:[^/@\s]+@)?github\.com(?::443)?\/)([^?#]+?)\/?$/i.exec(
        url,
      )?.[1];
    const repo = path?.replace(/\.git$/i, "").toLowerCase();
    if (!repo || !validRepo(repo)) {
      if (!skipped.has(remote))
        report(
          `skipping remote ${remote}: ${path ? "invalid repository" : "not GitHub"}`,
        );
      skipped.add(remote);
    } else if (!seen.has(repo)) {
      seen.add(repo);
      candidates.push({ repo, remote });
    }
  }
  return candidates;
}
