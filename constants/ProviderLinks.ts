/**
 * How many items one request of a provider-ID link's library lookup asks for
 * (utils/providerLinks/findLibraryItem.ts). Stock Jellyfin cannot be asked for
 * a provider id, only for items that have one, so the lookup reads the whole
 * catalog of that kind in pages of this size with the smallest payload the
 * server allows. Larger pages mean fewer round trips and a slower first
 * answer; see the benchmark in docs/provider-links.md.
 */
export const PROVIDER_LINK_LOOKUP_PAGE_SIZE = 2000;

/**
 * How long one page of that lookup may take before it counts as failed and
 * the resolver offers Retry. The SDK's client sets no timeout of its own, so
 * a server that stops answering would hold the lookup forever. A page of
 * PROVIDER_LINK_LOOKUP_PAGE_SIZE answered in about 0.3 s on the benchmark's
 * loopback server; this leaves room for a slow link and a busy server.
 */
export const PROVIDER_LINK_LOOKUP_REQUEST_TIMEOUT = 20_000;
