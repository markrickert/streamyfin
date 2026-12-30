/**
 * Anonymous reads from GitHub's container registry, which stores each debug
 * build as the single file of an OCI artifact tagged with its fingerprint.
 */
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  BUILD_CACHE_DOWNLOAD_TIMEOUT_MS,
  BUILD_CACHE_LOOKUP_TIMEOUT_MS,
  BUILD_CACHE_PACKAGE,
} from "../../constants/BuildCache";

const REGISTRY = "https://ghcr.io";

export interface Build {
  url: string;
  digest: string;
  token: string;
}

/**
 * The build an owner published under `tag`, or null when there is none. Throws
 * for a private package, which would otherwise look like a missing build.
 */
export async function findBuild(
  owner: string,
  tag: string,
): Promise<Build | null> {
  const repo = `${owner.toLowerCase()}/${BUILD_CACHE_PACKAGE}`;
  const signal = AbortSignal.timeout(BUILD_CACHE_LOOKUP_TIMEOUT_MS);
  const auth = await fetch(
    `${REGISTRY}/token?scope=repository:${repo}:pull&service=ghcr.io`,
    { signal },
  );
  // ghcr.io answers 401 for a private package, 403 for one that does not exist.
  if (auth.status === 401)
    throw new Error(
      `ghcr.io/${repo} needs a sign-in to download. Make the package public in its settings.`,
    );
  if ([403, 404].includes(auth.status)) return null;
  if (!auth.ok) throw new Error(`ghcr.io answered ${auth.status}`);
  const { token } = (await auth.json()) as { token: string };
  const response = await fetch(`${REGISTRY}/v2/${repo}/manifests/${tag}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.oci.image.manifest.v1+json",
    },
    signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`ghcr.io answered ${response.status}`);
  const manifest = (await response.json()) as { layers: { digest: string }[] };
  const { digest } = manifest.layers[0];
  return { url: `${REGISTRY}/v2/${repo}/blobs/${digest}`, digest, token };
}

export async function downloadBuild(build: Build, file: string) {
  const response = await fetch(build.url, {
    headers: { Authorization: `Bearer ${build.token}` },
    signal: AbortSignal.timeout(BUILD_CACHE_DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok || !response.body)
    throw new Error(`download answered ${response.status}`);
  const hash = createHash("sha256");
  await pipeline(
    Readable.fromWeb(response.body as never),
    async function* (chunks: AsyncIterable<Buffer>) {
      for await (const chunk of chunks) {
        hash.update(chunk);
        yield chunk;
      }
    },
    createWriteStream(file),
  );
  if (`sha256:${hash.digest("hex")}` !== build.digest)
    throw new Error("download does not match its digest");
}
