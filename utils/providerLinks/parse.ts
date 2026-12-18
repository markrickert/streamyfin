/** The providers a `streamyfin://open/<provider>/<id>` link can name. */
export type LinkProvider = "imdb" | "tvdb";

export type ProviderLink = { provider: LinkProvider; id: string };

// An IMDb title id: movies and series alike. Seven digits until 2017, eight
// since; the room above that is for the ids still to come. Names (`nm`) and
// other kinds are not titles and are refused.
const IMDB_TITLE_ID = /^tt\d{7,10}$/;
// A TVDB series id: a positive integer, up to ten digits including padding,
// within what the server stores.
const TVDB_SERIES_ID = /^\d{1,10}$/;

/**
 * The provider and id a `streamyfin://open/...` link carries, or null when
 * it is not one this app opens. The segments come from the link, so anyone
 * can write them: they are checked here, before any request goes out.
 * docs/provider-links.md documents the format.
 */
export function parseProviderLink(
  segments: readonly string[] | string | undefined,
): ProviderLink | null {
  if (!Array.isArray(segments) || segments.length !== 2) return null;
  const [provider, rawId] = segments.map((segment) => segment.toLowerCase());

  if (provider === "imdb" && IMDB_TITLE_ID.test(rawId)) {
    return { provider, id: rawId };
  }
  if (provider === "tvdb" && TVDB_SERIES_ID.test(rawId)) {
    const id = rawId.replace(/^0+/, "");
    return id ? { provider, id } : null;
  }
  return null;
}
