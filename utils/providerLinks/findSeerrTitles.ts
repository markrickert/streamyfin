import uniqBy from "lodash/uniqBy";
import { PROVIDER_LINK_LOOKUP_REQUEST_TIMEOUT } from "@/constants/ProviderLinks";
import type { SeerrApi } from "@/hooks/useSeerr";
import { isMovieOrTvResult } from "@/utils/seerr/media";
import {
  MediaType,
  type MovieResult,
  type TvResult,
} from "@/utils/seerr/types";
import type { ProviderLink } from "./parse";

/** A movie or series Seerr found for a link, named by its TMDB id. */
export type SeerrTitle = MovieResult | TvResult;

/**
 * The movies and series Seerr finds for a link's provider id, each once.
 *
 * Seerr reads an `imdb:` or `tvdb:` query as a lookup of that id on TMDB
 * rather than a title search, and answers with TMDB's movies, series and
 * people for it in one page. People are not titles; a TVDB link names a
 * series, so its movies are dropped too, as the library lookup does. TMDB
 * numbers movies and series apart, so one is told from the other by both.
 *
 * Throws when Seerr does: an empty answer means Seerr knows no such title,
 * never that it could not be asked.
 */
export async function findSeerrTitles({
  seerrApi,
  link,
  signal,
  timeoutMs = PROVIDER_LINK_LOOKUP_REQUEST_TIMEOUT,
}: {
  seerrApi: Pick<SeerrApi, "search">;
  link: ProviderLink;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<SeerrTitle[]> {
  signal?.throwIfAborted();
  // Seerr's patterns are lower case; the parsed link already is.
  const { results } = await seerrApi.search(
    { query: `${link.provider}:${link.id}`, page: 1 },
    { signal, timeout: timeoutMs },
  );
  if (!Array.isArray(results))
    throw new Error("Incomplete Seerr search response");
  const titles = results
    .filter(isMovieOrTvResult)
    .filter((title) => Number.isSafeInteger(title.id) && Number(title.id) > 0)
    .filter(
      (title) => link.provider !== "tvdb" || title.mediaType === MediaType.TV,
    );
  return uniqBy(titles, (title) => `${title.mediaType}:${title.id}`);
}
