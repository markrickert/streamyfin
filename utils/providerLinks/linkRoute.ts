// Where a provider-ID link opens inside the app. The tab groups that hold the
// resolver and the pages it opens: the shared group
// app/(auth)/(tabs)/(home,libraries,search,more,tv-favorites,tv-watchlists).
// Over any other signed-in screen, the link opens over the whole app, at
// app/(auth)/linked/ (docs/provider-links.md).
import { useEffect } from "react";

const LINK_TAB_GROUPS = [
  "(home)",
  "(libraries)",
  "(search)",
  "(more)",
  "(tv-favorites)",
  "(tv-watchlists)",
] as const;
type LinkTabGroup = (typeof LINK_TAB_GROUPS)[number];

// A bare `streamyfin://open` (or `/open`), with nothing after it but a query.
const BARE_PROVIDER_LINK = /^(?:streamyfin:\/\/\/?|\/)?open\/?(?=$|[?#])(.*)$/i;
// Any other provider-ID link: what follows `open/`.
const PROVIDER_LINK = /^(?:streamyfin:\/\/\/?|\/)?open\/(.+)$/i;

/** The root route a link opens over the whole app at, the resolver's path. */
const ROOT_LINK_ROUTE = "linked";
// Keep untrusted link segments away from the sibling detail and settings pages.
export const ROOT_RESOLVER = `${ROOT_LINK_ROUTE}/open`;
/**
 * The group the root title pages sit in. The title pages build their onward
 * links from the tab group at segment 2 (`/(auth)/(tabs)/${segments[2]}/…`),
 * so under `(auth)/linked/(home)/` they link into Home's pages.
 */
export const ROOT_LINK_PAGES = `/(auth)/${ROOT_LINK_ROUTE}/(home)`;

/** The tab group of a route's segments that holds the link pages, or null. */
export const linkTabGroupOf = (
  segments: readonly string[],
): LinkTabGroup | null => {
  if (segments[0] !== "(auth)" || segments[1] !== "(tabs)") return null;
  const group = segments[2];
  return LINK_TAB_GROUPS.includes(group as LinkTabGroup)
    ? (group as LinkTabGroup)
    : null;
};

/** Whether a route's segments are the root link routes. */
export const isRootLinkRoute = (segments: readonly string[]): boolean =>
  segments[0] === "(auth)" && segments[1] === ROOT_LINK_ROUTE;

// The route on screen, as the root layout last saw it: the native intent
// runs outside React, before Expo Router resolves the link.
let origin: readonly string[] = [];

/** Notes the route on screen. For the root layout and specs. */
export const noteProviderLinkOrigin = (segments: readonly string[]) => {
  origin = segments;
};

/** Keeps the route on screen noted for the native intent. */
export const useProviderLinkOrigin = (segments: readonly string[]) => {
  useEffect(() => {
    noteProviderLinkOrigin(segments);
  }, [segments]);
};

/**
 * Whether a link opened over the noted route goes over the whole app: any
 * signed-in screen outside the link tabs (TV settings, the players, the root
 * link routes themselves). Expo Router would switch to Home's tab, or pop a
 * full-screen route away to reach the tabs, and Back would not find the
 * screen the link interrupted. The login screen, and a launch, keep the
 * shared group's route.
 */
const opensOverTheApp = (segments: readonly string[]): boolean => {
  if (segments[0] !== "(auth)") return false;
  if (segments[1] === "(tabs)") {
    return segments[2] !== undefined && linkTabGroupOf(segments) === null;
  }
  return segments[1] !== undefined;
};

/**
 * The path a warm provider-ID link opens at when it goes over the whole app,
 * or null to leave it to the shared group's resolver.
 */
export const rootProviderLinkPath = (path: string): string | null => {
  if (!opensOverTheApp(origin)) return null;
  const bare = BARE_PROVIDER_LINK.exec(path);
  if (bare) return `/${ROOT_RESOLVER}/invalid${bare[1]}`;
  const link = PROVIDER_LINK.exec(path);
  return link ? `/${ROOT_RESOLVER}/${link[1]}` : null;
};

/**
 * The path a bare `streamyfin://open` opens at, or null for any other link.
 * Expo Router would read the lone word as a library id and open the library
 * route; given a segment, it reaches the resolver, which reports the link as
 * invalid.
 *
 * Every other provider-ID link goes through as it is: Expo Router resolves
 * `/open/...` against the route on screen, so a link opened in the running
 * app lands in the tab on screen, or in Home's stack from the login screen;
 * a cold launch lands in Home's stack, with Home under it. Over the other
 * signed-in screens, rootProviderLinkPath has it first.
 */
export const bareProviderLinkPath = (path: string): string | null => {
  const match = BARE_PROVIDER_LINK.exec(path);
  return match ? `/open/invalid${match[1]}` : null;
};
