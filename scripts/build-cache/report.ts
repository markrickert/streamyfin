import {
  DOWNLOAD_PROGRESS_INTERVAL_MS,
  DOWNLOAD_PROGRESS_PERCENT,
} from "../../constants/BuildCache";
import { redact } from "./process";

export type Report = (message: string) => void;

export function cacheLogger(
  write: Report = console.info,
  env: Record<string, string | undefined> = process.env,
  token?: string,
): Report {
  return (message) =>
    write(
      `[build cache] ${redact(message, env, token).replace(/\s+/g, " ").trim()}`,
    );
}

export const formatBytes = (bytes: number) =>
  bytes < 1024
    ? `${Math.round(bytes)} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const formatDuration = (ms: number) =>
  ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;

export function downloadProgress(
  total: number,
  report: Report,
  now = Date.now,
) {
  const started = now();
  let lastTime = started;
  let lastPercent = 0;
  let received = 0;
  const percent = () => Math.floor((received / total) * 100);
  const counts = () =>
    total > 0
      ? `${formatBytes(received)} of ${formatBytes(total)} (${percent()}%)`
      : `${formatBytes(received)} (total unknown)`;

  return {
    update(bytes: number) {
      received = bytes;
      const time = now();
      if (total > 0 && bytes === total) return;
      if (
        time - lastTime < DOWNLOAD_PROGRESS_INTERVAL_MS &&
        !(total > 0 && percent() - lastPercent >= DOWNLOAD_PROGRESS_PERCENT)
      )
        return;
      report(`downloaded ${counts()}`);
      lastTime = time;
      lastPercent = percent();
    },
    finish() {
      const ms = Math.max(1, now() - started);
      report(
        `downloaded ${counts()} in ${formatDuration(ms)} (${formatBytes((received * 1000) / ms)}/s)`,
      );
    },
  };
}
