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

const usableSources = (
  artifacts: Artifact[],
  ctx: RunContext,
  rejected?: (artifact: Artifact, reason: string) => void,
): Artifact[] =>
  artifacts.filter((artifact) => {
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

/** Lists non-expired local candidates from any branch in this repository. */
export const localSources = (
  artifacts: Artifact[],
  ctx: RunContext,
  rejected?: (artifact: Artifact, reason: string) => void,
): Artifact[] =>
  usableSources(artifacts, ctx, rejected).sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );

/** Picks the newest artifact from the PR, develop, or the current CI branch. */
export const pickSource = (
  artifacts: Artifact[],
  ctx: RunContext,
): Artifact | undefined => {
  const usable = usableSources(artifacts, ctx);
  if (ctx.pullRequest) return pickRelease(usable, ctx);

  usable.sort((a, b) => b.created_at.localeCompare(a.created_at));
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
  const source = pickSource(artifacts, ctx);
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
