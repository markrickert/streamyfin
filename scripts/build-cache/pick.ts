import { REBUILD_BEFORE_EXPIRY_MS } from "../../constants/BuildCache";
import {
  pickSource as pickRelease,
  type Artifact as ReleaseArtifact,
  type RunContext as ReleaseContext,
  TRUSTED_BRANCH,
} from "../ci/find-native-build";
export interface Artifact extends ReleaseArtifact {
  size_in_bytes?: number;
  expires_at?: string;
  archive_download_url?: string;
}
export interface RunContext extends ReleaseContext {
  currentBranch?: string;
}
type PickPolicy = "ci" | "local";

export const currentBranchFromEnv = (
  env: Record<string, string | undefined>,
) =>
  env.GITHUB_REF_TYPE === "branch" &&
  (env.GITHUB_EVENT_NAME === "push" ||
    env.GITHUB_EVENT_NAME === "workflow_dispatch")
    ? env.GITHUB_REF_NAME || undefined
    : undefined;

const isSameRepo = (artifact: Artifact, ctx: RunContext) =>
  Number.isSafeInteger(ctx.repositoryId) &&
  ctx.repositoryId > 0 &&
  artifact.workflow_run?.repository_id === ctx.repositoryId &&
  artifact.workflow_run.head_repository_id === ctx.repositoryId;

/**
 * Picks a usable artifact under the given policy.
 * - `ci`: the newest from this pull request, else the newest from `develop` or the current branch.
 * - `local`: the newest non-expired artifact from any branch in this repo.
 * Fork artifacts are rejected under both policies.
 */
export const pickSource = (
  artifacts: Artifact[],
  ctx: RunContext,
  policy: PickPolicy = "ci",
  rejected?: (artifact: Artifact, reason: string) => void,
): Artifact | undefined => {
  const usable = artifacts.filter((artifact) => {
    if (artifact.expired === false && isSameRepo(artifact, ctx)) return true;
    rejected?.(
      artifact,
      artifact.expired === false
        ? "wrong repository"
        : artifact.expired
          ? "expired"
          : "missing expiry status",
    );
    return false;
  });
  if (policy !== "local" && ctx.pullRequest) return pickRelease(usable, ctx);

  usable.sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (policy === "local") {
    if (rejected) {
      for (const other of usable.slice(1)) {
        rejected(other, `older than artifact ${usable[0].id}`);
      }
    }
    return usable[0];
  }
  return usable.find(
    (a) =>
      a.workflow_run.head_branch === TRUSTED_BRANCH ||
      (!!ctx.currentBranch && a.workflow_run.head_branch === ctx.currentBranch),
  );
};

/**
 * Returns true when CI must build an ensure variant because no trusted
 * non-expired artifact exists or the newest one expires within 14 days.
 */
export const needsBuild = (
  artifacts: Artifact[],
  ctx: RunContext,
  now: Date | number = Date.now(),
): boolean => {
  const source = pickSource(artifacts, ctx, "ci");
  if (!source?.expires_at) {
    return true;
  }
  const expiresAtMs = Date.parse(source.expires_at);
  if (Number.isNaN(expiresAtMs)) {
    return true;
  }
  const nowMs = now instanceof Date ? now.getTime() : now;
  return expiresAtMs - nowMs < REBUILD_BEFORE_EXPIRY_MS;
};
