import { hashFor } from "./fingerprint";
import {
  type FetchLike,
  fetchPullRequestCommits,
  listArtifacts,
} from "./github";
import { currentBranchFromEnv, needsBuild, type RunContext } from "./pick";
import {
  artifactName,
  type Form,
  type Os,
  VARIANTS,
  type Variant,
  variantById,
} from "./variants";

export interface CliDeps {
  hashFor?: typeof hashFor;
  fetch?: FetchLike;
  stdout?: (message: string) => void;
  stderr?: (message: string) => void;
  env?: Record<string, string | undefined>;
}

class UsageError extends Error {}
class MissError extends Error {}

const validVariantIds = (): string => VARIANTS.map((v) => v.id).join(", ");

const parseOs = (value: string | undefined): Os => {
  if (value === "ios" || value === "android") return value;
  throw new UsageError(`Unknown os "${value ?? ""}" (expected ios or android)`);
};

const parseForm = (value: string | undefined): Form => {
  if (value === "phone" || value === "tv") return value;
  throw new UsageError(`Unknown form "${value ?? ""}" (expected phone or tv)`);
};

const requireVariant = (id: string | undefined): Variant => {
  if (!id) {
    throw new UsageError(
      `Missing <variantId> (valid variants: ${validVariantIds()})`,
    );
  }
  const variant = variantById(id);
  if (!variant) {
    throw new UsageError(
      `Unknown variant "${id}" (valid variants: ${validVariantIds()})`,
    );
  }
  return variant;
};

const computeHash = (
  hashFn: typeof hashFor,
  variant: Variant,
  env: Record<string, string | undefined>,
): string => {
  try {
    return hashFn({ os: variant.os, form: variant.form }, { env });
  } catch (error) {
    throw new MissError(error instanceof Error ? error.message : String(error));
  }
};

/** Executes the build-cache CLI and returns the process exit code. */
export const runCli = async (
  argv: readonly string[],
  deps: CliDeps = {},
): Promise<number> => {
  const hashFn = deps.hashFor ?? hashFor;
  const httpFetch = deps.fetch ?? fetch;
  const stdout =
    deps.stdout ??
    ((message: string) => {
      process.stdout.write(message);
    });
  const stderr =
    deps.stderr ??
    ((message: string) => {
      process.stderr.write(message);
    });
  const env = deps.env ?? process.env;

  const [command, ...rest] = argv;

  try {
    switch (command) {
      case "hash": {
        if (rest.length !== 2) {
          throw new UsageError("Usage: hash <os> <form>");
        }
        const os = parseOs(rest[0]);
        const form = parseForm(rest[1]);
        stdout(`${hashFn({ os, form }, { env })}\n`);
        return 0;
      }
      case "name": {
        if (rest.length < 1 || rest.length > 2) {
          throw new UsageError("Usage: name <variantId> [hash]");
        }
        const variant = requireVariant(rest[0]);
        const hash = rest[1] ?? computeHash(hashFn, variant, env);
        stdout(`${artifactName(variant, hash)}\n`);
        return 0;
      }
      case "needs-build": {
        if (rest.length < 1 || rest.length > 2) {
          throw new UsageError("Usage: needs-build <variantId> [hash]");
        }
        const variant = requireVariant(rest[0]);
        const hash = rest[1] ?? computeHash(hashFn, variant, env);
        const name = artifactName(variant, hash);
        const token = env.GITHUB_TOKEN?.trim() ?? "";
        const repository = env.GITHUB_REPOSITORY?.trim() ?? "";
        const repositoryId = Number(env.REPOSITORY_ID);
        if (
          !repository ||
          !token ||
          !env.REPOSITORY_ID?.trim() ||
          !Number.isFinite(repositoryId)
        ) {
          throw new MissError(
            "Missing GITHUB_REPOSITORY, REPOSITORY_ID, or GITHUB_TOKEN",
          );
        }
        try {
          const ctx: RunContext = {
            repositoryId,
            currentBranch: currentBranchFromEnv(env),
            pullRequest: env.PR_HEAD_REF
              ? {
                  headRef: env.PR_HEAD_REF,
                  headRepositoryId: Number(env.PR_HEAD_REPO_ID),
                  commits: await fetchPullRequestCommits(
                    repository,
                    Number(env.PR_NUMBER),
                    token,
                    httpFetch,
                  ),
                }
              : undefined,
          };
          const artifacts = await listArtifacts(
            repository,
            name,
            token,
            httpFetch,
          );
          stdout(needsBuild(artifacts, ctx) ? "build\n" : "skip\n");
          return 0;
        } catch (error) {
          throw new MissError(
            error instanceof Error ? error.message : String(error),
          );
        }
      }
      default: {
        throw new UsageError(
          `Unknown command "${command ?? ""}" (expected hash, name or needs-build)`,
        );
      }
    }
  } catch (error) {
    if (error instanceof UsageError) {
      stderr(`${error.message}\n`);
      return 64;
    }
    if (error instanceof MissError) {
      stderr(`${error.message}\n`);
      return 2;
    }
    throw error;
  }
};

if (require.main === module) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((error) => {
      process.stderr.write(
        `${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exit(1);
    });
}
