export const CACHE_ENTRY_MARKER = ".streamyfin-cache-entry";
export const MAX_DOWNLOAD_BYTES = 1024 ** 3;
export const MAX_EXPANDED_BYTES = 2 * MAX_DOWNLOAD_BYTES;
export const MAX_ARTIFACT_ATTEMPTS_PER_REPO = 3;
export const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;
// Show slow transfers periodically and fast ones at meaningful byte milestones.
export const DOWNLOAD_PROGRESS_INTERVAL_MS = 2_000;
export const DOWNLOAD_PROGRESS_PERCENT = 10;
// An unresponsive device must let cache lookup fall back to a local build.
export const ADB_PROBE_TIMEOUT_MS = 5_000;
// A stuck `gh` must let cache lookup fall back to a local build.
export const GH_TOKEN_TIMEOUT_MS = 5_000;
// A stuck fingerprint run must let Expo fall back to a local build.
export const FINGERPRINT_TIMEOUT_MS = 2 * 60 * 1000;
export const MAX_ARCHIVE_MEMBERS = 100_000;
export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_CACHE_GB = 10;
export const DEFAULT_REPO = "streamyfin/streamyfin";
// Local remote discovery must not stall the build.
export const GIT_REMOTE_TIMEOUT_MS = 2_000;
export const REBUILD_BEFORE_EXPIRY_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_PROCESS_BUFFER_BYTES = 128 * 1024 * 1024;
export const MAX_REDIRECTS = 5;
export const MAX_PAX_HEADER_BYTES = 1024 * 1024;
export const TEMP_ENTRY_TTL_MS = 60 * 60 * 1000;
