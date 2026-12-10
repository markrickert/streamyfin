/** Shared GitHub Actions API helpers for build-cache and CI scripts. */
import { DOWNLOAD_TIMEOUT_MS } from "../../constants/BuildCache";
import type { Artifact } from "./pick";
import { redact } from "./process";

export type TokenSource = "GITHUB_TOKEN env" | "gh auth token" | "none";
export const LOGIN_HINT = "Run gh auth login or set GITHUB_TOKEN.";
export class GitHubHttpError extends Error {
  constructor(
    readonly summary: string,
    readonly details: string,
    readonly hint: string,
  ) {
    super(`${summary} (${details}). ${hint}`);
  }
}

export async function httpError(
  response: Response,
  url: string,
  token: string,
  source: TokenSource,
) {
  const { pathname, origin } = new URL(url);
  const repo = pathname.split("/").slice(2, 4).join("/");
  const safe = (text: string) =>
    redact(text, process.env, token).replace(/\s+/g, " ").trim();
  const { status, headers } = response;
  // A storage error can carry a large blob. Only GitHub returns API diagnostics.
  if (origin !== "https://api.github.com") {
    await response.body?.cancel();
    return new GitHubHttpError(
      safe(
        `Artifact storage ${status} ${pathname}: ${response.statusText || "download failed"}`,
      ),
      `token source: ${source}`,
      "Artifact storage rejected the download. Retry to get a fresh link.",
    );
  }
  const body = await response.json().catch(() => null);
  const message =
    typeof body?.message === "string"
      ? body.message
      : response.statusText || "No error message";
  const details = [`token source: ${source}`];
  let hint = `GitHub returned ${status}. Retry the cache lookup.`;
  if (status === 403 || status === 429) {
    const remaining = headers.get("x-ratelimit-remaining");
    const rawReset = headers.get("x-ratelimit-reset");
    const date = new Date(Number(rawReset) * 1000);
    const reset =
      rawReset && Number.isFinite(date.getTime())
        ? date.toLocaleString()
        : null;
    details.push(
      `x-ratelimit-remaining: ${remaining ?? "unknown"}`,
      `x-ratelimit-reset: ${reset ?? "unknown"}`,
    );
    if (
      status === 429 ||
      remaining === "0" ||
      /rate limit/i.test(message) ||
      headers.has("retry-after")
    )
      hint = `GitHub rate limit reached. Wait ${reset ? `until ${reset}` : "for the rate limit to reset"} or authenticate.`;
    else if (source !== "none")
      hint = `Token cannot read ${repo}. Check fine-grained token repository access or SSO.`;
  } else if (status === 401) {
    hint = "Token invalid or expired. Refresh the credential.";
  } else if (status === 404) {
    hint =
      "Repository or artifact not found. Check repository access and that the artifact still exists.";
  }
  if (source === "none") hint += ` ${LOGIN_HINT}`;
  return new GitHubHttpError(
    safe(`GitHub ${status} ${pathname}: ${message}`),
    safe(details.join(", ")),
    safe(hint),
  );
}

const PER_PAGE = 100;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export const githubHeaders = (token: string): Record<string, string> => ({
  Accept: "application/vnd.github+json",
  // Expo's CLI swaps the global fetch for one without a default User-Agent,
  // and GitHub answers 403 to a request that has none.
  "User-Agent": "streamyfin-build-cache",
  Authorization: `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
});

/** Fetches JSON from the GitHub REST API, throwing on non-2xx responses. */
export const githubJson = async <T>(
  url: string,
  token: string,
  fetchFn: FetchLike = fetch,
  source: TokenSource = token ? "GITHUB_TOKEN env" : "none",
): Promise<T> => {
  if (new URL(url).origin !== "https://api.github.com")
    throw new Error("Invalid GitHub API origin");
  const response = await fetchFn(url, {
    headers: githubHeaders(token),
    redirect: "error",
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw await httpError(response, url, token, source);
  }
  return (await response.json()) as T;
};

/** Lists all matching GitHub Actions artifacts across pages. */
export const listArtifacts = async (
  repository: string,
  name: string,
  token: string,
  fetchFn: FetchLike = fetch,
  source: TokenSource = token ? "GITHUB_TOKEN env" : "none",
): Promise<Artifact[]> => {
  const artifacts: Artifact[] = [];
  let page = 1;
  let total = Number.POSITIVE_INFINITY;
  while (artifacts.length < total) {
    const body = await githubJson<{
      total_count: number;
      artifacts: Artifact[];
    }>(
      `https://api.github.com/repos/${repository}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=${PER_PAGE}&page=${page}`,
      token,
      fetchFn,
      source,
    );
    total = body.total_count;
    artifacts.push(...body.artifacts);
    if (body.artifacts.length < PER_PAGE) break;
    page += 1;
  }
  return artifacts.filter((artifact) => artifact.name === name);
};

/** Fetches all commit SHAs belonging to a pull request. */
export const fetchPullRequestCommits = async (
  repository: string,
  prNumber: number,
  token: string,
  fetchFn: FetchLike = fetch,
): Promise<Set<string>> => {
  const commits = new Set<string>();
  let page = 1;
  for (;;) {
    const body = await githubJson<{ sha: string }[]>(
      `https://api.github.com/repos/${repository}/pulls/${prNumber}/commits?per_page=${PER_PAGE}&page=${page}`,
      token,
      fetchFn,
    );
    for (const commit of body) commits.add(commit.sha);
    if (body.length < PER_PAGE) return commits;
    page += 1;
  }
};
