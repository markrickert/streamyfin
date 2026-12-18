import type { UserDto } from "@jellyfin/sdk/lib/generated-client/models";
import { type Href, usePathname, useSegments } from "expo-router";
import { useEffect, useRef } from "react";
import useRouter from "@/hooks/useAppRouter";
import { releaseLaunchScreen } from "@/utils/atoms/launch";
import {
  holdProviderLink,
  takeProviderLink,
} from "@/utils/providerLinks/pendingLink";

/**
 * Decides whether the current route matches the sign-in state. Returned by
 * `useProtectedRoute` so the splash screen stays up until any launch redirect
 * has landed on the right screen.
 */
export function redirectForAuth(
  user: UserDto | null,
  segments: readonly string[],
): "/login" | "/(auth)/(tabs)/(home)/" | null {
  const inAuthGroup = segments.length > 1 && segments[0] === "(auth)";
  const isTopShelfLaunchRoute = segments[0] === "topshelf";

  if (!user?.Id && inAuthGroup) {
    return "/login";
  }
  if (user?.Id && !inAuthGroup && !isTopShelfLaunchRoute) {
    return "/(auth)/(tabs)/(home)/";
  }
  return null;
}

/**
 * JellyfinProvider's auth guard: signed out to the login screen, signed in
 * to Home, once the stored session was restored (`loaded`). A provider-ID
 * link that sent a signed-out user to sign in opens, Home under it, in place
 * of Home when they do (docs/provider-links.md).
 */
export function useProtectedRoute(user: UserDto | null, loaded = false) {
  const segments = useSegments() as readonly string[];
  const pathname = usePathname();
  const router = useRouter();
  const splashHiddenRef = useRef(false);
  // Signed in as the guard last decided: a resolver the user signed out of
  // had its lookup bound to that session, and is not carried to the next.
  const signedInRef = useRef(false);

  useEffect(() => {
    // Wait for Expo Router's initial state to resolve. The `/` route matches
    // the tabs index with segments ["(auth)", "(tabs)"].
    if (!loaded || segments.length === 0) return;
    const wasSignedIn = signedInRef.current;
    signedInRef.current = Boolean(user?.Id);

    const target = redirectForAuth(user, segments);
    if (target === "/login" && !wasSignedIn) holdProviderLink(pathname);
    if (target === "/(auth)/(tabs)/(home)/") {
      const link = takeProviderLink();
      if (link) {
        // Built from the link, so the typed routes cannot check it. Home is
        // under it, as on a cold launch.
        router.replace(link as Href, { withAnchor: true });
        return;
      }
    }
    if (target) {
      router.replace(target);
      return;
    }

    // TabsIndexGate renders a redirect in place of the navigator at the tabs index.
    if (!splashHiddenRef.current && segments.at(-1) !== "(tabs)") {
      splashHiddenRef.current = true;
      releaseLaunchScreen();
    }
  }, [user, segments, pathname, loaded, router]);
}
