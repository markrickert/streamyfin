/** Name of the container registry package holding CI's debug builds. */
export const BUILD_CACHE_PACKAGE = "streamyfin-build-cache";

/** Owner whose builds are tried first, before the one `origin` points at. */
export const BUILD_CACHE_UPSTREAM_OWNER = "streamyfin";

/** How long a registry lookup may take before the app is built locally. */
export const BUILD_CACHE_LOOKUP_TIMEOUT_MS = 15_000;

/** How long one build download may take before the app is built locally. */
export const BUILD_CACHE_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
