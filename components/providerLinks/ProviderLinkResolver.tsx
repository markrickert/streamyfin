import { type Href, useSegments } from "expo-router";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Platform, View } from "react-native";
import { Button } from "@/components/Button";
import { Text } from "@/components/common/Text";
import { useScaledTVTypography } from "@/constants/TVTypography";
import useRouter from "@/hooks/useAppRouter";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { findLibraryItem } from "@/utils/providerLinks/findLibraryItem";
import {
  isRootLinkRoute,
  linkTabGroupOf,
  ROOT_LINK_PAGES,
} from "@/utils/providerLinks/linkRoute";
import { parseProviderLink } from "@/utils/providerLinks/parse";
import { getTopShelfItemPath } from "@/utils/tvDiscovery/itemPath";

const HOME = "/(auth)/(tabs)/(home)";

type Status = "looking" | "miss" | "failed";

/**
 * The screen a `streamyfin://open/<provider>/<id>` link lands on: it finds
 * the title in the active user's libraries and replaces itself with the
 * title's page in the same stack, so Back skips it. A cold launch has Home
 * under it (the Home stack's anchor); a link in a running app opens in the
 * tab on screen, over the screen it interrupted, or over the whole app
 * (app/(auth)/linked/) from any other signed-in screen, which Back then
 * returns to. docs/provider-links.md documents the links.
 */
export function ProviderLinkResolver({
  link: segments,
  pageSize,
}: {
  link: string[] | string | undefined;
  /** For specs: the page size the lookup reads the catalog in. */
  pageSize?: number;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const route = useSegments() as readonly string[];
  // Over the whole app, the title opens at the root as well: in a tab's
  // stack it would close the screen the link opened over.
  const pages = isRootLinkRoute(route)
    ? ROOT_LINK_PAGES
    : `/(auth)/(tabs)/${linkTabGroupOf(route) ?? "(home)"}`;
  const api = useAtomValue(apiAtom);
  const userId = useAtomValue(userAtom)?.Id;
  const [status, setStatus] = useState<Status>("looking");
  const [attempt, setAttempt] = useState(0);

  const provider = parseProviderLink(segments)?.provider;
  const id = parseProviderLink(segments)?.id;

  useEffect(() => {
    // Signed out, the auth guard takes the app to the login screen.
    if (!provider || !id || !api || !userId) return;

    // Leaving the screen, a new session or a retry ends this lookup: its
    // late answer must not open a page over whatever the user is on now.
    const controller = new AbortController();
    setStatus("looking");
    findLibraryItem({
      api,
      userId,
      link: { provider, id },
      signal: controller.signal,
      pageSize,
    }).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "miss") {
          setStatus("miss");
          return;
        }
        // Built from the server's answer at run time, so the typed routes
        // cannot check it. The page replaces this screen in its own tab's
        // stack: another tab's would leave the resolver under it, and Back
        // would land on it.
        const page = getTopShelfItemPath({
          id: result.item.Id,
          type: result.item.Type,
        }).replace(HOME, pages);
        router.replace(page as Href);
      },
      () => {
        if (!controller.signal.aborted) setStatus("failed");
      },
    );
    return () => controller.abort();
  }, [api, attempt, id, pageSize, pages, provider, router, userId]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  // Over the whole app, the tabs are under this screen: dismiss to them. A
  // replace or a navigate would stack a second tab bar on top.
  const overTheApp = pages === ROOT_LINK_PAGES;
  const goHome = useCallback(
    () => (overTheApp ? router.dismissTo(HOME) : router.replace(HOME)),
    [overTheApp, router],
  );
  const leave = useCallback(() => router.back(), [router]);

  if (!provider || !id) {
    return (
      <Message title={t("provider_links.invalid")}>
        <Action label={t("provider_links.go_home")} onPress={goHome} primary />
      </Message>
    );
  }
  if (status === "miss") {
    return (
      <Message title={t("provider_links.not_in_library")}>
        <Action label={t("provider_links.go_home")} onPress={goHome} primary />
      </Message>
    );
  }
  if (status === "failed") {
    return (
      <Message title={t("provider_links.lookup_failed")}>
        <Action label={t("provider_links.retry")} onPress={retry} primary />
        <Action label={t("common.cancel")} onPress={leave} />
      </Message>
    );
  }
  return (
    <Message title={t("provider_links.looking")} busy>
      <Action label={t("common.cancel")} onPress={leave} primary />
    </Message>
  );
}

function Message({
  title,
  busy,
  children,
}: {
  title: string;
  busy?: boolean;
  children: React.ReactNode;
}) {
  const typography = useScaledTVTypography();
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 32,
        gap: 24,
        backgroundColor: "black",
      }}
    >
      {busy ? <ActivityIndicator color='white' /> : null}
      <Text
        className='text-center font-semibold text-lg'
        style={Platform.isTV ? { fontSize: typography.title } : undefined}
        accessibilityRole='header'
      >
        {title}
      </Text>
      <View style={{ gap: 12, width: Platform.isTV ? 480 : 260 }}>
        {children}
      </View>
    </View>
  );
}

function Action({
  label,
  onPress,
  primary,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
}) {
  return (
    <Button
      onPress={onPress}
      color={primary ? (Platform.isTV ? "white" : "purple") : "black"}
      hasTVPreferredFocus={primary}
    >
      {label}
    </Button>
  );
}
