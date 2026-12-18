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

These historical measurements predate requesting `SortName` and checking group
boundaries. A miss now always includes an empty final request. A match on the
last row of the catalog also requires that request when both sort keys are
present. Earlier hits can finish on the matching page. Rerun before release
to measure the updated payload, request counts and timings.

Run on 2026-12-18 against a disposable stock Jellyfin 12.4.0 (portable Linux build,
SQLite, loopback, one admin user) with a synthetic catalog: 20,000 movies and 3,000
series, each with an IMDb id and the series with a TVDB id, read from NFO files with
internet metadata off. The late title sorts last, so it is on the final page. Each line
used the earlier `findLibraryItem` through the SDK: the first, cold run, then the median
of three warm ones.

| Case | Catalog read | Page size | Requests | Cold | Warm median |
| --- | --- | --- | --- | --- | --- |
| IMDb late match | 23,000 movies and series | 500 | 46 | 11.1 s | 9.9 s |
| IMDb full miss | 23,000 | 500 | 47 | 10.2 s | 10.0 s |
| IMDb late match | 23,000 | 1,000 | 23 | 6.0 s | 5.7 s |
| IMDb full miss | 23,000 | 1,000 | 24 | 5.8 s | 6.0 s |
| IMDb late match | 23,000 | **2,000** | 12 | 3.7 s | 3.7 s |
| IMDb full miss | 23,000 | **2,000** | 12 | 3.7 s | 3.7 s |
| IMDb late match | 23,000 | 5,000 | 5 | 2.5 s | 2.5 s |
| IMDb full miss | 23,000 | 5,000 | 5 | 2.5 s | 2.5 s |
| TVDB late match | 3,000 series | 1,000 | 3 | 0.36 s | 0.31 s |
| TVDB full miss | 3,000 | 1,000 | 4 | 0.34 s | 0.34 s |

Time follows the number of requests more than the number of items: a page of 2,000 is
about 640 KB and answers in about 0.3 s. 2,000 is the default; 5,000 is faster on this
machine but sends about 1.6 MB a response to phones and TVs. The earlier scan only
needed an empty request on a miss when the last data page was full.

Cancellation: aborting 50 ms into a full-miss lookup rejected it with `CanceledError`
53 ms after it started, with no further request.

Not measured: a remote server over Wi-Fi or a mobile link (add the round trip to each
request), and a phone or TV parsing the responses.

### Added cost of the Seerr fallback

Before the pagination change, a Bun run with the SDK over an in-memory HTTP double used 20,000 movies and 3,000
series with IMDb and TMDB ids and the default page size of 2,000. A full IMDb miss
took 12 Jellyfin requests. A simulated Seerr movie match added one search and 11
Jellyfin requests, including the empty final page. The median of five warm runs
after one cold run was 19.7 ms for the added work and 42.3 ms for the whole lookup.

These timings exclude server processing and network latency. Repeat the full miss
with stock Jellyfin and a configured Seerr server before release.
