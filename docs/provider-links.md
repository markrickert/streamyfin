# Provider-ID links

Streamyfin opens a movie or series from a link that carries its IMDb or TVDB id, on
whichever Jellyfin server and account are active. An integration (a list site, a bot,
a share sheet) can link a title without knowing anything about the user's server.

## Format

```text
streamyfin://open/imdb/<IMDb title id>
streamyfin://open/tvdb/<TVDB series id>
```

| Link | Opens |
| --- | --- |
| `streamyfin://open/imdb/tt0133093` | The movie with IMDb id `tt0133093` |
| `streamyfin://open/imdb/tt0903747` | The series with IMDb id `tt0903747` |
| `streamyfin://open/tvdb/121361` | The series with TVDB id `121361` |

- One id per link. Nothing may follow the id.
- An IMDb id is `tt` followed by 7 to 10 digits: a title, movie or series. Other IMDb
  ids (`nm…` for people) are refused.
- A TVDB id is a positive series number of up to ten digits. Leading zeros are ignored.
- The provider name and the `tt` prefix are read without regard to case.

A link that does not match, a bare `streamyfin://open` included, is reported as invalid
before any request reaches the server. Season, episode and person links are not supported.

## What the user sees

The link lands on a short-lived resolver screen. It searches every library the
signed-in user can see on the active server and replaces itself with the title's
existing page in the same stack, so Back skips it. Where it lands is decided as the link
arrives (`utils/providerLinks/linkRoute.ts`, from `app/+native-intent.ts`), from the
screen showing at that moment.

- **Cold launch**: the resolver opens in Home's stack, with Home under it. Back from the
  title goes Home.
- **Running app, on a tab with title pages** (Home, Search, Library, More, and the TV
  Favorites and Watchlists tabs): the resolver opens on that tab's stack, over the screen
  the link interrupted. Back from the title returns to exactly that screen.
- **Running app, on any other signed-in screen** (TV Settings, a full-screen route such
  as the video or music player): the resolver opens over the whole app, at the root
  (`app/(auth)/linked/open/`), and replaces itself with the same movie or series screen there.
  Back from the title returns to exactly that screen, which stays as it was. Pages opened
  from that title go into a second set of tabs above it, because they link into a tab's
  stack: Back still unwinds them in order.
- **Running app, on the login screen**: the resolver opens in Home's stack, as on a cold
  launch.

- **Found**: the movie page, or the series page. When several items carry the id (two
  libraries, two versions), the same one opens on every tap.
- **After a library miss**, Streamyfin searches the configured Seerr server for
  `imdb:<id>` or `tvdb:<id>`. If Seerr is unconfigured, the link offers Seerr settings.
  An empty search shows a title-not-found message. Multiple distinct matches appear as
  Seerr search results. Choose a title to open its Seerr detail page, or cancel to
  leave without opening one. Back from either screen returns to the previous screen
  or to Home on a cold launch.
- **One Seerr match** prompts a second library lookup for the exact TMDB id and
  media type. An accessible match opens in Jellyfin. Otherwise, after the last page
  succeeds, the existing Seerr detail page shows availability and the actions the
  user has permission to take. Opening the link never requests or plays anything.
- **Search failed**: any failed page leaves the outcome unknown. Retry starts over. A
  page that takes longer than `PROVIDER_LINK_LOOKUP_REQUEST_TIMEOUT` (20 s) counts as
  failed: the SDK's client sets no timeout of its own.
- **Searching**: Cancel leaves the screen, and a lookup that is left opens nothing.

## Sign-in and session changes

- **Cold launch**: the resolver waits for the stored session to be restored, and looks
  the title up in it without showing the login screen.
- **Signed out**: the auth guard (`hooks/useProtectedRoute.ts`) holds the link as it sends
  the user to sign in (`utils/providerLinks/pendingLink.ts`). Whichever account completes
  sign-in, the guard opens the resolver in Home's stack in place of Home, so Back from the
  title goes Home. A link tapped on the login screen is held the same way. The held link
  opens once. The newest open link replaces it. Malformed input shows the invalid-link
  message after sign-in without looking up the earlier title.
- **Signed out from a lookup**: the lookup belonged to that session. It is not held, and
  the next sign-in lands on Home.
- **Two links in a row**: a newer open link ends the older lookup and takes that
  resolver out of its stack, so a late answer opens nothing and Back skips it. This also
  applies when the new link is malformed. A title found while
  another screen covers its resolver opens when the user goes back to it.
- **Account or server change**: a lookup belongs to the account and server it started in
  (`accountKeyFor`, the server id and the user id). Changing either cancels it, and says
  so with Retry, which looks the title up in the session now active. Returning to the
  original session also requires Retry. A new address for
  the same server (the home network, the address migration) starts it again there.

## How the search works

Stock Jellyfin can filter on whether an item has an IMDb or TVDB id, not on its value.
The lookup (`utils/providerLinks/findLibraryItem.ts`) asks `/Items` for the user's
movies and series (series only for TVDB) that have the provider's id, with
`ProviderIds` and `SortName` requested, images and user data disabled, and a page
limit of `PROVIDER_LINK_LOOKUP_PAGE_SIZE` (`constants/ProviderLinks.ts`). Each
request advances by the number of rows returned, even on a short page. Only an
empty page confirms a miss. Repeated item ids or a mismatched offset offer Retry.

[Stock Jellyfin v10.11.5](https://github.com/jellyfin/jellyfin/blob/v10.11.5/Jellyfin.Server.Implementations/Item/BaseItemRepository.cs#L1545-L1601)
orders this query by `SortName`, then `Name`, then `DateCreated`. Starting at the
first exact provider match, Streamyfin chooses the lowest matching item id among
consecutive rows with the same `SortName` and `Name`. It stops at the first
different pair, fetching another page only if the group reaches the page end.
If the first match lacks either key, Streamyfin chooses the lowest matching id
on that page. It cannot break ties across pages without both keys.

Seerr results are distinct by media type and TMDB id. People are ignored, and only
series qualify for TVDB links. A malformed single-page response or an invalid TMDB
id for an eligible result offers Retry. The TMDB check uses the same pagination and user
as the first lookup, restricted to the matched type. Retry starts from the original
provider id even after a Seerr or TMDB lookup error.

## Benchmark

On 2026-12-18, we ran `findLibraryItem` at `2c5e0a210` with Bun 1.4.5 and
`@jellyfin/sdk` 1.0.2 against stock Jellyfin 12.4.0 (Linux, SQLite, loopback).
One admin could see all 20,000 movies and 3,000 series in a disposable copy of
the synthetic NFO catalog. Every title had an IMDb id and every series had a
TVDB id. No title had a TMDB id.

Each case ran four times with the default 2,000-row limit. We interleaved
the IMDb full misses and TMDB lookups in four pairs, running each TMDB lookup
immediately after its IMDb miss. First means the first call for that case
on the same running server. We kept caches
between calls and report the median of the next three as warm. We timed each
call with `performance.now()` through resolution or rejection and counted
outgoing SDK requests with an Axios interceptor. Counts held across all four runs.

| Case | Provider id | Rows returned | Requests | First (ms) | Warm median (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| IMDb first movie | `tt90000001` | 2,000 | 1 | 760.95 | 354.43 |
| IMDb movie on last data page | `tt8999999` | 23,000 | 12 | 4,589.23 | 3,586.14 |
| IMDb full miss | `tt0133093` | 23,000 | 13 | 4,122.66 | 3,790.41 |
| TMDB movie miss after IMDb miss | `603` | 0 | 1 | 107.04 | 78.33 |
| TVDB first series | `9000001` | 2,000 | 1 | 172.80 | 150.60 |
| TVDB last series | `8999999` | 3,000 | 3 | 317.07 | 284.37 |
| TVDB full miss | `121361` | 3,000 | 3 | 279.79 | 285.61 |
| IMDb miss cancelled at 50 ms | `tt0133093` | 0 | 1 | 52.45 | 50.67 |

The late IMDb movie's name group ended on page 12. The last TVDB series
needed an empty third page to confirm the group boundary. Both full misses
also included a final empty page. Aborting via `AbortController` rejected
each cancelled lookup with `CanceledError` before the first page returned.
No further page was requested.

### Added cost of the TMDB lookup

Immediately after each full IMDb miss, we called the same lookup with TMDB
id `603` and media type `movie`. The TMDB row measures that call alone.
Jellyfin's provider filter returned an empty first page, so this measures
only the cost when no movies carry TMDB ids. The two calls together took
14 requests, 4,229.70 ms on the first pair and 3,873.00 ms for the median
of the three warm pairs.

No disposable Seerr server was available. These timings exclude Seerr search,
a scan of TMDB-tagged titles, remote network latency and parsing on a phone or TV.
