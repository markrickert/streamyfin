// Which provider-ID link is in charge (docs/provider-links.md): the one held
// through the sign-in a signed-out link sent the user to, and the newest
// resolver, ahead of every older one still looking.
import { ROOT_LINK_ROUTE } from "./linkRoute";
import { parseProviderLink } from "./parse";

// The resolver's path, in either place it opens: the shared group's
// `/open/...`, or the root `/linked/...`.
const RESOLVER_PATH = new RegExp(`^/(?:open|${ROOT_LINK_ROUTE})/(.+)$`, "i");

let held: string | null = null;

/**
 * Holds the link the resolver at `pathname` shows, for the sign-in the auth
 * guard is sending the user to: the newest one held wins. A malformed link,
 * or any other path, leaves the one held as it is.
 */
export const holdProviderLink = (pathname: string) => {
  const match = RESOLVER_PATH.exec(pathname);
  const link = match ? parseProviderLink(match[1].split("/")) : null;
  if (!link) return;
  held = `/(auth)/(tabs)/(home)/open/${link.provider}/${link.id}`;
};

/** The resolver path of the link held, once: taking it drops it. */
export const takeProviderLink = (): string | null => {
  const link = held;
  held = null;
  return link;
};

/** Drops the link held. For specs. */
export const dropProviderLink = () => {
  held = null;
};

let newest = 0;
const listeners = new Set<() => void>();

/**
 * Puts a resolver's link ahead of every link still looking, and answers its
 * turn: a resolver whose turn is no longer the newest stops. A held link is
 * not touched: the resolver showing it may be the one claiming, and the next
 * link held replaces it.
 */
export const claimProviderLink = (): number => {
  newest += 1;
  for (const listener of listeners) listener();
  return newest;
};

/** The newest resolver's turn. */
export const newestProviderLink = () => newest;

/** Calls `listener` whenever a newer link takes over. */
export const subscribeNewestProviderLink = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
