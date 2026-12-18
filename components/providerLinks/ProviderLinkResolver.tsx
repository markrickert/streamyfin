import {
  type Href,
  useIsFocused,
  useNavigation,
  useRoute,
  useSegments,
} from "expo-router";
import { useAtomValue } from "jotai";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Platform, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/Button";
import { Text } from "@/components/common/Text";
import SeerrPoster from "@/components/posters/SeerrPoster";
import { SearchItemWrapper } from "@/components/search/SearchItemWrapper";
import {
  TVSeerrMovieSection,
  TVSeerrTvSection,
} from "@/components/search/TVSeerrSearchResults";
import { useScaledTVTypography } from "@/constants/TVTypography";
import useRouter from "@/hooks/useAppRouter";
import { useSeerrSession } from "@/hooks/useSeerr";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { accountKeyFor } from "@/utils/audiobooks/storage";
import { findLibraryItem } from "@/utils/providerLinks/findLibraryItem";
import {
  findSeerrTitles,
  type SeerrTitle,
} from "@/utils/providerLinks/findSeerrTitles";
import {
  isRootLinkRoute,
  linkTabGroupOf,
  ROOT_LINK_PAGES,
} from "@/utils/providerLinks/linkRoute";
import { parseProviderLink } from "@/utils/providerLinks/parse";
import {
  claimProviderLink,
  newestProviderLink,
  subscribeNewestProviderLink,
} from "@/utils/providerLinks/pendingLink";
import { getTopShelfItemPath } from "@/utils/tvDiscovery/itemPath";

const CANCELLED = Symbol("cancelled");
const HOME = "/(auth)/(tabs)/(home)";

const seerrPage = (title: SeerrTitle) =>
  `${HOME}/seerr/page?id=${title.id}&mediaType=${title.mediaType}`;

type Status =
  | "looking"
  | "not_found"
  | { choices: SeerrTitle[]; account: string }
  | "setup"
  | "seerr_failed"
  | "failed"
  | "session_changed";

/**
 * The screen a `streamyfin://open/<provider>/<id>` link lands on: it finds
 * the title in the active user's libraries and replaces itself with the
 * title's page in the same stack, so Back skips it. A cold launch has Home
 * under it (the Home stack's anchor); a link in a running app opens in the
 * tab on screen, over the screen it interrupted, or over the whole app
 * (app/(auth)/linked/) from any other signed-in screen, which Back then
 * returns to. Signed out, the auth guard carries the link through sign-in.
 *
 * The lookup belongs to the account and server it started in, and to the
 * newest link: a session change cancels it, a newer link ends it and takes
 * this screen out of the stack. docs/provider-links.md documents the links.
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
  const navigation = useNavigation();
  const routeKey = useRoute().key;
  const focused = useIsFocused();
  const route = useSegments() as readonly string[];
  const { client: seerrApi } = useSeerrSession();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const userId = user?.Id;
  // The session's identity: the server's id and the user's, whatever address
  // the server is reached at.
  const account = accountKeyFor(user);
  const [status, setStatus] = useState<Status>("looking");
  const [attempt, setAttempt] = useState(0);
  // The title's page, with the account it was found for.
  const [found, setFound] = useState<{ page: string; account: string }>();
  // The account the lookup started in. A ref: binding it must not restart
  // the lookup it binds.
  const boundRef = useRef<string | null | typeof CANCELLED>(null);
  const activeLookup = useRef<AbortController | null>(null);

  const provider = parseProviderLink(segments)?.provider;
  const id = parseProviderLink(segments)?.id;

  // Even invalid input supersedes a pending title.
  const [turn, setTurn] = useState<number>();
  useEffect(() => {
    setTurn(claimProviderLink());
  }, [id, provider]);
  const newest = useSyncExternalStore(
    subscribeNewestProviderLink,
    newestProviderLink,
  );
  const superseded = turn !== undefined && turn !== newest;

  useEffect(() => {
    // Signed out, the auth guard takes the app to the login screen.
    if (!provider || !id || !userId || !account) return;
    if (turn === undefined || superseded) return;
    // Bound to another session: cancelled. Only Retry starts it again.
    if (boundRef.current !== null && boundRef.current !== account) {
      boundRef.current = CANCELLED;
      setFound(undefined);
      setStatus("session_changed");
      return;
    }
    if (!api) return;
    boundRef.current = account;

    // Leaving the screen, a new session, a newer link or a retry ends this
    // lookup: its late answer must not open a page over whatever the user is
    // on now. So does a new address of the same server, then asked again.
    const controller = new AbortController();
    activeLookup.current = controller;
    setStatus("looking");
    setFound(undefined);
    const { signal } = controller;
    const library = { api, userId, signal, pageSize };
    const link = { provider, id };
    const resolve = async () => {
      let result = await findLibraryItem({ ...library, link });
      if (signal.aborted) return;
      if (result.kind === "miss") {
        if (!seerrApi) return setStatus("setup");
        const titles = await findSeerrTitles({ seerrApi, link, signal }).catch(
          () => null,
        );
        if (signal.aborted) return;
        if (!titles) return setStatus("seerr_failed");
        if (!titles.length) return setStatus("not_found");
        if (titles.length > 1) return setStatus({ choices: titles, account });
        const title = titles[0];
        const tmdb = {
          provider: "tmdb" as const,
          id: String(title.id),
          mediaType: title.mediaType,
        };
        result = await findLibraryItem({ ...library, link: tmdb });
        if (signal.aborted) return;
        if (result.kind === "miss") {
          return setFound({
            page: seerrPage(title),
            account,
          });
        }
      }
      setFound({
        page: getTopShelfItemPath({
          id: result.item.Id,
          type: result.item.Type,
        }),
        account,
      });
    };
    resolve().catch(() => {
      if (!signal.aborted) setStatus("failed");
    });
    return () => controller.abort();
  }, [
    account,
    api,
    attempt,
    id,
    pageSize,
    provider,
    seerrApi,
    superseded,
    turn,
    userId,
  ]);

  const overTheApp = isRootLinkRoute(route);
  // Over the whole app, the title opens at the root as well: in a tab's
  // stack it would close the screen the link opened over.
  const pages = overTheApp
    ? ROOT_LINK_PAGES
    : `/(auth)/(tabs)/${linkTabGroupOf(route) ?? "(home)"}`;

  // The page opens while this screen shows: from under another screen, a
  // replace would take that one's place. Back to it, the page opens then.
  useEffect(() => {
    if (!found || found.account !== account || superseded || !focused) return;
    // Built from the server's answer at run time, so the typed routes cannot
    // check it. The page replaces this screen in its own tab's stack:
    // another tab's would leave the resolver under it, and Back would land
    // on it.
    router.replace(found.page.replace(HOME, pages) as Href);
  }, [account, focused, found, pages, router, superseded]);

  // A newer link took over: Back from its title must not land here.
  useEffect(() => {
    if (!superseded) return;
    const state = navigation.getState();
    const at = state?.routes.findIndex((entry) => entry.key === routeKey);
    if (!state || at === undefined || at < 0 || state.routes.length < 2) {
      return;
    }
    navigation.dispatch({
      type: "RESET",
      payload: {
        ...state,
        routes: state.routes.filter((entry) => entry.key !== routeKey),
        index: Math.max(0, state.index - (at <= state.index ? 1 : 0)),
      },
    });
  }, [navigation, routeKey, superseded]);

  const retry = useCallback(() => {
    boundRef.current = null;
    setAttempt((count) => count + 1);
  }, []);
  // Over the whole app, the tabs are under this screen: dismiss to them. A
  // replace or a navigate would stack a second tab bar on top.
  const goHome = useCallback(
    () => (overTheApp ? router.dismissTo(HOME) : router.replace(HOME)),
    [overTheApp, router],
  );
  const leave = useCallback(() => {
    activeLookup.current?.abort();
    router.back();
  }, [router]);

  if (!provider || !id) {
    return (
      <Message title={t("provider_links.invalid")}>
        <Action label={t("provider_links.go_home")} onPress={goHome} primary />
      </Message>
    );
  }
  if (typeof status === "object" && status.account === account && !superseded) {
    return (
      <TitleChoices
        titles={status.choices}
        onSelect={(title) =>
          setFound({ page: seerrPage(title), account: status.account })
        }
        onCancel={leave}
      />
    );
  }
  if (status === "not_found") {
    return (
      <Message title={t("provider_links.not_found")}>
        <Action label={t("provider_links.go_home")} onPress={goHome} primary />
      </Message>
    );
  }
  if (status === "setup") {
    return (
      <Message title={t("provider_links.seerr_not_set_up")}>
        <Action
          label={t("provider_links.seerr_settings")}
          onPress={() => router.replace(`${pages}/seerr/settings` as Href)}
          primary
        />
        <Action label={t("provider_links.go_home")} onPress={goHome} />
      </Message>
    );
  }
  if (status === "session_changed") {
    return (
      <Message title={t("provider_links.session_changed")}>
        <Action label={t("provider_links.retry")} onPress={retry} primary />
        <Action label={t("provider_links.go_home")} onPress={goHome} />
      </Message>
    );
  }
  if (status === "failed" || status === "seerr_failed") {
    return (
      <Message
        title={
          status === "failed"
            ? t("provider_links.lookup_failed")
            : t("provider_links.seerr_failed")
        }
      >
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

function TitleChoices({
  titles,
  onSelect,
  onCancel,
}: {
  titles: SeerrTitle[];
  onSelect: (title: SeerrTitle) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const typography = useScaledTVTypography();
  const movies = titles.filter((title) => title.mediaType === "movie");
  const series = titles.filter((title) => title.mediaType === "tv");
  const renderPoster = (item: SeerrTitle) => (
    <SeerrPoster item={item} onPress={() => onSelect(item)} />
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "black" }}>
      <ScrollView contentContainerStyle={{ paddingVertical: 24, gap: 16 }}>
        <Text
          accessibilityRole='header'
          style={Platform.isTV ? { fontSize: typography.title } : undefined}
          className='px-4 text-center font-semibold text-lg'
        >
          {t("provider_links.multiple_matches")}
        </Text>
        {Platform.isTV ? (
          <>
            <TVSeerrMovieSection
              title={t("search.request_movies")}
              items={movies}
              isFirstSection
              onItemPress={onSelect}
            />
            <TVSeerrTvSection
              title={t("search.request_series")}
              items={series}
              isFirstSection={!movies.length}
              onItemPress={onSelect}
            />
          </>
        ) : (
          <>
            <SearchItemWrapper
              header={t("search.request_movies")}
              items={movies}
              renderItem={renderPoster}
            />
            <SearchItemWrapper
              header={t("search.request_series")}
              items={series}
              renderItem={renderPoster}
            />
          </>
        )}
        <View style={{ alignSelf: "center" }}>
          <Action label={t("common.cancel")} onPress={onCancel} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
