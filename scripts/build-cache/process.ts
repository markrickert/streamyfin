/** Shared process execution, result types, and repo-root resolution. */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { MAX_PROCESS_BUFFER_BYTES } from "../../constants/BuildCache";

const ROOT = resolve(__dirname, "../..");

interface ProcessResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  cwd?: string;
  env: Record<string, string | undefined>;
  timeout?: number;
}

export type RunProcess = (
  command: string,
  args: readonly string[],
  options: RunOptions,
) => ProcessResult;

export type BinaryResult =
  { path: string; reason?: undefined } | { path: null; reason: string };

/** Returns the repository root directory. */
export const repoRoot = (): string => ROOT;

/** Spawns a command synchronously and folds any spawn error into stderr. */
export const defaultRun: RunProcess = (command, args, options) => {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env as NodeJS.ProcessEnv,
    encoding: "utf8",
    maxBuffer: MAX_PROCESS_BUFFER_BYTES,
    timeout: options.timeout,
    killSignal: "SIGKILL",
  });
  const rawStderr = result.stderr ?? "";
  const errorMessage = result.error?.message;
  const stderr =
    errorMessage && !rawStderr.includes(errorMessage)
      ? [rawStderr, errorMessage].filter((part) => part.length > 0).join("\n")
      : rawStderr;
  // A child that exits 0 after a timeout or spawn error must not read as success.
  const status = result.error && result.status === 0 ? null : result.status;
  return {
    status,
    stdout: result.stdout ?? "",
    stderr,
  };
};

export const childEnvironment = (env: Record<string, string | undefined>) => {
  const { GITHUB_TOKEN, GH_TOKEN, ...child } = env;
  return child;
};

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const redact = (
  message: string,
  env: Record<string, string | undefined>,
  token?: string,
) => {
  let safe = message.replace(
    /(https?:\/\/[^\s?#]+)\?[^\s]*/gi,
    "$1?[redacted]",
  );
  for (const secret of [
    env.GITHUB_TOKEN,
    env.GH_TOKEN,
    env.SENTRY_AUTH_TOKEN,
    token,
  ]) {
    if (secret) safe = safe.replaceAll(secret, "[redacted]");
  }
  return safe.replace(
    /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g,
    "[redacted]",
  );
};

export const redactLine = (
  message: string,
  env: Record<string, string | undefined>,
  token?: string,
) => redact(message, env, token).replace(/\s+/g, " ").trim();
