import {
  type CultureDto,
  SubtitlePlaybackMode,
} from "@jellyfin/sdk/lib/generated-client";
import { useQueryClient } from "@tanstack/react-query";
import { Directory, Paths } from "expo-file-system";
import { Image } from "expo-image";
import { useAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  FlatList,
  Platform,
  View,
  type ViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { bitrateOptions } from "@/components/BitrateSelector";
import { TVPasswordEntryModal } from "@/components/login/TVPasswordEntryModal";
import { TVPINEntryModal } from "@/components/login/TVPINEntryModal";
import { stillWatchingPresetLabel } from "@/components/settings/stillWatchingPresetLabel";
import type { TVOptionItem } from "@/components/tv";
import { TVBelowTabBar, useTVBelowTabBarContentTop } from "@/components/tv";
import type {
  TVSettingsHandlers,
  TVSettingsItem,
  TVSettingsStepperItem,
} from "@/components/tv/settings/TVSettingsList";
import { TVSettingsListItem } from "@/components/tv/settings/TVSettingsList";
import { PERMISSION_ASKED_KEY } from "@/constants/Notifications";
import {
  SAVED_SUBTITLES_CACHE_DIR,
  SUBTITLE_PREFETCH_CACHE_DIR,
} from "@/constants/Playback";
import {
  STILL_WATCHING_PRESET_ORDER,
  type StillWatchingPreset,
} from "@/constants/StillWatching";
import { TVPadding } from "@/constants/TVSizes";
import { useMediaPreferences } from "@/hooks/useMediaPreferences";
import { useTVOptionModal } from "@/hooks/useTVOptionModal";
import { useTVUserSwitchModal } from "@/hooks/useTVUserSwitchModal";
import { APP_LANGUAGES } from "@/i18n";
import { clearCache as clearAudioCache } from "@/providers/AudioStorage";
import {
  apiAtom,
  cacheVersionAtom,
  useJellyfin,
  userAtom,
} from "@/providers/JellyfinProvider";
import { useSyncPlay } from "@/providers/SyncPlayProvider";
import {
  AudioTranscodeMode,
  defaultValues,
  getActiveVideoPlayerEngine,
  InactivityTimeout,
  isNativeChromeActive,
  isNativePlayerSupportedTV,
  type MpvCacheMode,
  type MpvVoDriver,
  type SegmentSkipMode,
  type Settings,
  TVTypographyScale,
  useSettings,
  VideoPlayer,
} from "@/utils/atoms/settings";
import { bitrateLabel } from "@/utils/bitrate";
import { INTEGRATION_CONFIG_KEY_PREFIX } from "@/utils/customHeaders";
import { ORIGINAL_LANGUAGE } from "@/utils/jellyfin/serverVersion";
import { storage } from "@/utils/mmkv";
import { requestTVFocus } from "@/utils/requestTVFocus";
import {
  getPreviousServers,
  type SavedServer,
  type SavedServerAccount,
} from "@/utils/secureCredentials";
import { coerceStillWatchingPreset } from "@/utils/stillWatching";
import { clearTopShelfCacheSafely } from "@/utils/topshelf/cache";
import { shouldShowMpvVoDriverSetting } from "@/utils/tv/settingsVisibility";

const SEGMENT_SKIP_ROWS: {
  key:
    | "skipIntro"
    | "skipOutro"
    | "skipRecap"
    | "skipCommercial"
    | "skipPreview";
  labelKey: string;
}[] = [
  { key: "skipIntro", labelKey: "skip_intro" },
  { key: "skipOutro", labelKey: "skip_outro" },
  { key: "skipRecap", labelKey: "skip_recap" },
  { key: "skipCommercial", labelKey: "skip_commercial" },
  { key: "skipPreview", labelKey: "skip_preview" },
];

const selectedLabel = <T,>(
  options: TVOptionItem<T>[],
  fallback: string,
): string => options.find((o) => o.selected)?.label ?? fallback;

// Covered by components/tv/settings/settingsTabRoot.test.tsx: a spec under app/
// would become a route.
export default function SettingsTV() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // The title rests where it did, whether or not the area starts below a tab bar.
  const contentTop = useTVBelowTabBarContentTop(120);
  const { settings, updateSettings, pluginSettings } = useSettings();
  const { available: syncPlayAvailable } = useSyncPlay();
  const { logout, loginWithSavedCredential, loginWithPassword } = useJellyfin();
  const [user] = useAtom(userAtom);
  const [api] = useAtom(apiAtom);
  const [, setCacheVersion] = useAtom(cacheVersionAtom);
  const { showOptions } = useTVOptionModal();
  const {
    updateMediaSettings,
    cultures,
    supportsOriginalAudioLanguage,
    isReady,
  } = useMediaPreferences();
  const { showUserSwitchModal } = useTVUserSwitchModal();
  const queryClient = useQueryClient();

  // PIN/Password modal state for user switching
  const [pinModalVisible, setPinModalVisible] = useState(false);
  const [passwordModalVisible, setPasswordModalVisible] = useState(false);
  const [selectedServer, setSelectedServer] = useState<SavedServer | null>(
    null,
  );
  const [selectedAccount, setSelectedAccount] =
    useState<SavedServerAccount | null>(null);

  // Track if any modal is open to disable background focus
  const isAnyModalOpen = pinModalVisible || passwordModalVisible;

  // The PIN and password prompts are overlays in this page: closed, they
  // leave the focus nowhere. Hand it back to the row that opened them. The
  // row used hasTVPreferredFocus for this, which a tab root must not set.
  const switchUserRowRef = useRef<ViewInstance>(null);
  const promptWasOpen = useRef(false);
  useEffect(() => {
    if (promptWasOpen.current && !isAnyModalOpen) {
      requestTVFocus(switchUserRowRef.current);
    }
    promptWasOpen.current = isAnyModalOpen;
  }, [isAnyModalOpen]);

  // Get current server and other accounts
  const currentServer = useMemo(() => {
    if (!api?.basePath) return null;
    const servers = getPreviousServers();
    return servers.find((s) => s.address === api.basePath) || null;
  }, [api?.basePath]);

  const otherAccounts = useMemo(() => {
    if (!currentServer || !user?.Id) return [];
    return currentServer.accounts.filter(
      (account) => account.userId !== user.Id,
    );
  }, [currentServer, user?.Id]);

  const hasOtherAccounts = otherAccounts.length > 0;

  // Handle account selection from modal
  const handleAccountSelect = async (account: SavedServerAccount) => {
    if (!currentServer) return;

    if (account.securityType === "none") {
      // Direct login with saved credential
      try {
        await loginWithSavedCredential(currentServer.address, account.userId);
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : t("server.session_expired");
        const isSessionExpired = errorMessage.includes(
          t("server.session_expired"),
        );
        Alert.alert(
          isSessionExpired
            ? t("server.session_expired")
            : t("login.connection_failed"),
          isSessionExpired ? t("server.please_login_again") : errorMessage,
        );
      }
    } else if (account.securityType === "pin") {
      // Show PIN modal
      setSelectedServer(currentServer);
      setSelectedAccount(account);
      setPinModalVisible(true);
    } else if (account.securityType === "password") {
      // Show password modal
      setSelectedServer(currentServer);
      setSelectedAccount(account);
      setPasswordModalVisible(true);
    }
  };

  // Handle successful PIN entry
  const handlePinSuccess = async () => {
    setPinModalVisible(false);
    if (selectedServer && selectedAccount) {
      try {
        await loginWithSavedCredential(
          selectedServer.address,
          selectedAccount.userId,
        );
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : t("server.session_expired");
        const isSessionExpired = errorMessage.includes(
          t("server.session_expired"),
        );
        Alert.alert(
          isSessionExpired
            ? t("server.session_expired")
            : t("login.connection_failed"),
          isSessionExpired ? t("server.please_login_again") : errorMessage,
        );
      }
    }
    setSelectedServer(null);
    setSelectedAccount(null);
  };

  // Handle password submission
  const handlePasswordSubmit = async (password: string) => {
    if (selectedServer && selectedAccount) {
      await loginWithPassword(
        selectedServer.address,
        selectedAccount.username,
        password,
      );
    }
    setPasswordModalVisible(false);
    setSelectedServer(null);
    setSelectedAccount(null);
  };

  // Handle switch user button press
  const handleSwitchUser = () => {
    if (!currentServer || !user?.Id) return;
    showUserSwitchModal(currentServer, user.Id, {
      onAccountSelect: handleAccountSelect,
    });
  };

  // Handle clearing all cache in the entire app
  const handleClearCache = async () => {
    Alert.alert(
      t("home.settings.storage.clear_all_cache_confirm"),
      t("home.settings.storage.clear_all_cache_confirm_desc"),
      [
        {
          text: t("common.cancel"),
          style: "cancel",
        },
        {
          text: t("common.ok"),
          onPress: async () => {
            try {
              // 1. Clear React Query Cache (memory & MMKV)
              storage.remove("REACT_QUERY_OFFLINE_CACHE");
              await queryClient.resetQueries();

              // 2. Clear expo-image cache (memory & disk)
              await Image.clearDiskCache();
              Image.clearMemoryCache();

              // 3. Clear AudioStorage (music) cache
              await clearAudioCache();

              // 4. Clear TopShelf cache
              clearTopShelfCacheSafely();

              // 5. Clear Subtitle Cache
              storage.remove("downloadedSubtitles.json");
              // The downloaded remote subtitles, and the sidecars the player
              // prefetches before an ExoPlayer session.
              for (const name of [
                SAVED_SUBTITLES_CACHE_DIR,
                SUBTITLE_PREFETCH_CACHE_DIR,
              ]) {
                const subtitlesDir = new Directory(Paths.cache, name);
                if (subtitlesDir.exists) {
                  await subtitlesDir.delete();
                }
              }

              // 6. Clear MMKV caches like extracted image colors and other non-essential storage keys
              const keysToKeep = [
                "settings",
                "serverUrl",
                "token",
                "user",
                "deviceId",
                "previousServers",
                PERMISSION_ASKED_KEY,
                "hasShownIntro",
                "multiAccountMigrated",
                "selectedTVServer",
                "downloads.v2.json",
              ];
              const allKeys = storage.getAllKeys();
              for (const key of allKeys) {
                // The per-integration header configs are settings, not cache —
                // clearing them would silently drop the user's proxy auth.
                if (
                  !keysToKeep.includes(key) &&
                  !key.startsWith(INTEGRATION_CONFIG_KEY_PREFIX)
                ) {
                  storage.remove(key);
                }
              }

              // 7. Increment cache version to force remount of components
              setCacheVersion((v) => v + 1);
            } catch (error) {
              console.error("Failed to clear cache:", error);
              Alert.alert(
                t("home.settings.toasts.error_deleting_files"),
                t("home.settings.storage.clear_all_cache_error_desc"),
              );
            }
          },
        },
      ],
    );
  };

  const currentAudioTranscode =
    settings.audioTranscodeMode || AudioTranscodeMode.Auto;
  const currentSubtitleMode =
    settings.subtitleMode || SubtitlePlaybackMode.Default;
  const currentAlignX = settings.subtitleAlignX ?? "center";
  const currentAlignY = settings.subtitleAlignY ?? "bottom";
  const currentTypographyScale =
    settings.tvTypographyScale || TVTypographyScale.Default;
  const currentCacheMode = settings.mpvCacheEnabled ?? "auto";
  const currentVoDriver = settings.mpvVoDriver ?? "gpu-next";
  const currentLanguage = settings.preferedLanguage;

  // Video player selection. MPV is the default; ExoPlayer is only offered
  // as an opt-in alternative on Android TV. The selector is hidden on
  // other platforms. Apple TV instead gets an opt-in toggle for the
  // experimental fully-native tvOS player (default off).
  //
  // Both read the ENGINE (getActiveVideoPlayerEngine), not the effective
  // renderer: the native toggle picks the controls layer only, and the
  // chrome decodes with the selected engine — so with the toggle on, the
  // ExoPlayer row and the engine-specific sections below must still
  // reflect the ExoPlayer pick.
  const isAndroidTv = Platform.OS === "android" && Platform.isTV;
  const currentVideoPlayer = getActiveVideoPlayerEngine(settings);
  const isMpv = currentVideoPlayer !== VideoPlayer.ExoPlayer;

  const languageName = (culture: CultureDto | null | undefined) =>
    culture?.DisplayName ||
    culture?.ThreeLetterISOLanguageName ||
    t("home.settings.subtitles.unknown_language");

  // The choices behind every option row, built when the screen renders so a
  // row's displayed value can name the selected one. The arrays are also what
  // the press handlers below hand to the option modal, but only when pressed.
  const audioTranscodeModeOptions: TVOptionItem<AudioTranscodeMode>[] = [
    {
      label: t("home.settings.audio.transcode_mode.auto"),
      value: AudioTranscodeMode.Auto,
      selected: currentAudioTranscode === AudioTranscodeMode.Auto,
    },
    {
      label: t("home.settings.audio.transcode_mode.stereo"),
      value: AudioTranscodeMode.ForceStereo,
      selected: currentAudioTranscode === AudioTranscodeMode.ForceStereo,
    },
    {
      label: t("home.settings.audio.transcode_mode.5_1"),
      value: AudioTranscodeMode.Allow51,
      selected: currentAudioTranscode === AudioTranscodeMode.Allow51,
    },
    {
      label: t("home.settings.audio.transcode_mode.passthrough"),
      value: AudioTranscodeMode.AllowAll,
      selected: currentAudioTranscode === AudioTranscodeMode.AllowAll,
    },
  ];

  const audioLanguageOptions: TVOptionItem<CultureDto | null>[] = (() => {
    const selectedLanguage =
      settings.defaultAudioLanguage?.ThreeLetterISOLanguageName;
    return [
      {
        label: t("home.settings.audio.none"),
        value: null,
        selected: !settings.defaultAudioLanguage,
      },
      ...(supportsOriginalAudioLanguage
        ? [
            {
              label: t("home.settings.audio.original_language"),
              value: {
                ThreeLetterISOLanguageName: ORIGINAL_LANGUAGE,
              } as CultureDto,
              selected: selectedLanguage === ORIGINAL_LANGUAGE,
            },
          ]
        : []),
      ...cultures.map((culture) => ({
        label: languageName(culture),
        value: culture,
        selected:
          selectedLanguage !== undefined &&
          culture.ThreeLetterISOLanguageName === selectedLanguage,
      })),
    ];
  })();

  const subtitleLanguageOptions: TVOptionItem<CultureDto | null>[] = (() => {
    const selectedLanguage =
      settings.defaultSubtitleLanguage?.ThreeLetterISOLanguageName;
    return [
      {
        label: t("home.settings.subtitles.none"),
        value: null,
        selected: !settings.defaultSubtitleLanguage,
      },
      ...cultures.map((culture) => ({
        label: languageName(culture),
        value: culture,
        selected:
          selectedLanguage !== undefined &&
          culture.ThreeLetterISOLanguageName === selectedLanguage,
      })),
    ];
  })();

  const subtitleModeOptions: TVOptionItem<SubtitlePlaybackMode>[] = [
    {
      label: t("home.settings.subtitles.modes.Default"),
      value: SubtitlePlaybackMode.Default,
      selected: currentSubtitleMode === SubtitlePlaybackMode.Default,
    },
    {
      label: t("home.settings.subtitles.modes.Smart"),
      value: SubtitlePlaybackMode.Smart,
      selected: currentSubtitleMode === SubtitlePlaybackMode.Smart,
    },
    {
      label: t("home.settings.subtitles.modes.OnlyForced"),
      value: SubtitlePlaybackMode.OnlyForced,
      selected: currentSubtitleMode === SubtitlePlaybackMode.OnlyForced,
    },
    {
      label: t("home.settings.subtitles.modes.Always"),
      value: SubtitlePlaybackMode.Always,
      selected: currentSubtitleMode === SubtitlePlaybackMode.Always,
    },
    {
      label: t("home.settings.subtitles.modes.None"),
      value: SubtitlePlaybackMode.None,
      selected: currentSubtitleMode === SubtitlePlaybackMode.None,
    },
  ];

  const fontOptions: TVOptionItem<string>[] = [
    {
      label: t("home.settings.subtitles.fonts.system"),
      value: "System",
    },
    {
      label: t("home.settings.subtitles.fonts.sans_serif"),
      value: "sans-serif",
    },
    { label: t("home.settings.subtitles.fonts.serif"), value: "serif" },
    {
      label: t("home.settings.subtitles.fonts.monospace"),
      value: "monospace",
    },
    {
      label: t("home.settings.subtitles.fonts.dyslexic"),
      value: "opendyslexic",
    },
  ].map((font) => ({
    ...font,
    selected: font.value === settings.subtitleFont,
  }));

  const subtitleColorOptions: TVOptionItem<string>[] = [
    { label: t("home.settings.subtitles.colors.white"), value: "#FFFFFF" },
    { label: t("home.settings.subtitles.colors.yellow"), value: "#FFFF00" },
    { label: t("home.settings.subtitles.colors.cyan"), value: "#00FFFF" },
    { label: t("home.settings.subtitles.colors.green"), value: "#00FF00" },
    {
      label: t("home.settings.subtitles.colors.magenta"),
      value: "#FF00FF",
    },
    { label: t("home.settings.subtitles.colors.red"), value: "#FF0000" },
  ].map((color) => ({
    ...color,
    selected: color.value === settings.subtitleColor,
  }));

  // MPV alignment options
  const alignXOptions: TVOptionItem<string>[] = [
    {
      label: t("home.settings.subtitles.align.left"),
      value: "left",
      selected: currentAlignX === "left",
    },
    {
      label: t("home.settings.subtitles.align.center"),
      value: "center",
      selected: currentAlignX === "center",
    },
    {
      label: t("home.settings.subtitles.align.right"),
      value: "right",
      selected: currentAlignX === "right",
    },
  ];

  const alignYOptions: TVOptionItem<string>[] = [
    {
      label: t("home.settings.subtitles.align.top"),
      value: "top",
      selected: currentAlignY === "top",
    },
    {
      label: t("home.settings.subtitles.align.center"),
      value: "center",
      selected: currentAlignY === "center",
    },
    {
      label: t("home.settings.subtitles.align.bottom"),
      value: "bottom",
      selected: currentAlignY === "bottom",
    },
  ];

  const cacheModeOptions: TVOptionItem<MpvCacheMode>[] = [
    {
      label: t("home.settings.buffer.cache_auto"),
      value: "auto",
      selected: currentCacheMode === "auto",
    },
    {
      label: t("home.settings.buffer.cache_yes"),
      value: "yes",
      selected: currentCacheMode === "yes",
    },
    {
      label: t("home.settings.buffer.cache_no"),
      value: "no",
      selected: currentCacheMode === "no",
    },
  ];

  const voDriverOptions: TVOptionItem<MpvVoDriver>[] = [
    {
      label: t("home.settings.vo_driver.gpu_next"),
      value: "gpu-next",
      selected: currentVoDriver === "gpu-next",
    },
    {
      label: t("home.settings.vo_driver.gpu"),
      value: "gpu",
      selected: currentVoDriver === "gpu",
    },
  ];

  // Video player backend options (Android TV only)
  const videoPlayerOptions: TVOptionItem<VideoPlayer>[] = [
    {
      label: t("home.settings.video_player.exoplayer"),
      value: VideoPlayer.ExoPlayer,
      selected: currentVideoPlayer === VideoPlayer.ExoPlayer,
    },
    {
      label: t("home.settings.video_player.mpv"),
      value: VideoPlayer.MPV,
      selected: currentVideoPlayer === VideoPlayer.MPV,
    },
  ];

  const typographyScaleOptions: TVOptionItem<TVTypographyScale>[] = [
    {
      label: t("home.settings.appearance.display_size_small"),
      value: TVTypographyScale.Small,
      selected: currentTypographyScale === TVTypographyScale.Small,
    },
    {
      label: t("home.settings.appearance.display_size_default"),
      value: TVTypographyScale.Default,
      selected: currentTypographyScale === TVTypographyScale.Default,
    },
    {
      label: t("home.settings.appearance.display_size_large"),
      value: TVTypographyScale.Large,
      selected: currentTypographyScale === TVTypographyScale.Large,
    },
    {
      label: t("home.settings.appearance.display_size_extra_large"),
      value: TVTypographyScale.ExtraLarge,
      selected: currentTypographyScale === TVTypographyScale.ExtraLarge,
    },
  ];

  const languageOptions: TVOptionItem<string | undefined>[] = [
    {
      label: t("home.settings.languages.system"),
      value: undefined,
      selected: !currentLanguage,
    },
    ...APP_LANGUAGES.map((lang) => ({
      label: lang.label,
      value: lang.value,
      selected: currentLanguage === lang.value,
    })),
  ];

  // Inactivity timeout options (TV security feature)
  const currentInactivityTimeout =
    settings.inactivityTimeout ?? InactivityTimeout.Disabled;

  const inactivityTimeoutOptions: TVOptionItem<InactivityTimeout>[] = [
    {
      label: t("home.settings.security.inactivity_timeout.disabled"),
      value: InactivityTimeout.Disabled,
      selected: currentInactivityTimeout === InactivityTimeout.Disabled,
    },
    {
      label: t("home.settings.security.inactivity_timeout.1_minute"),
      value: InactivityTimeout.OneMinute,
      selected: currentInactivityTimeout === InactivityTimeout.OneMinute,
    },
    {
      label: t("home.settings.security.inactivity_timeout.5_minutes"),
      value: InactivityTimeout.FiveMinutes,
      selected: currentInactivityTimeout === InactivityTimeout.FiveMinutes,
    },
    {
      label: t("home.settings.security.inactivity_timeout.15_minutes"),
      value: InactivityTimeout.FifteenMinutes,
      selected: currentInactivityTimeout === InactivityTimeout.FifteenMinutes,
    },
    {
      label: t("home.settings.security.inactivity_timeout.30_minutes"),
      value: InactivityTimeout.ThirtyMinutes,
      selected: currentInactivityTimeout === InactivityTimeout.ThirtyMinutes,
    },
    {
      label: t("home.settings.security.inactivity_timeout.1_hour"),
      value: InactivityTimeout.OneHour,
      selected: currentInactivityTimeout === InactivityTimeout.OneHour,
    },
    {
      label: t("home.settings.security.inactivity_timeout.4_hours"),
      value: InactivityTimeout.FourHours,
      selected: currentInactivityTimeout === InactivityTimeout.FourHours,
    },
    {
      label: t("home.settings.security.inactivity_timeout.24_hours"),
      value: InactivityTimeout.TwentyFourHours,
      selected: currentInactivityTimeout === InactivityTimeout.TwentyFourHours,
    },
  ];

  const stillWatchingOptions: TVOptionItem<StillWatchingPreset>[] =
    STILL_WATCHING_PRESET_ORDER.map((preset) => ({
      label: stillWatchingPresetLabel(t, preset),
      value: preset,
      selected:
        preset === coerceStillWatchingPreset(settings.stillWatchingPreset),
    }));

  // Segment skip: same auto/ask/none choice for every segment type.
  const segmentSkipModeLabel = (mode: SegmentSkipMode) =>
    t(`home.settings.other.segment_skip_${mode}`);

  const buildSegmentSkipOptions = (
    current: SegmentSkipMode,
  ): TVOptionItem<SegmentSkipMode>[] => [
    {
      label: t("home.settings.other.segment_skip_auto"),
      value: "auto",
      selected: current === "auto",
    },
    {
      label: t("home.settings.other.segment_skip_ask"),
      value: "ask",
      selected: current === "ask",
    },
    {
      label: t("home.settings.other.segment_skip_none"),
      value: "none",
      selected: current === "none",
    },
  ];

  // Press handlers by row id. The descriptors above carry only data, so the
  // rows can memoize on it; what a press does — opening the modal or an
  // action — lives here, rebuilt on every render so it never closes over a
  // stale settings snapshot.
  const pressHandlers: Record<string, () => void> = {
    switchUser: handleSwitchUser,
    inactivityTimeout: () =>
      showOptions({
        title: t("home.settings.security.inactivity_timeout.title"),
        options: inactivityTimeoutOptions,
        onSelect: (value) => updateSettings({ inactivityTimeout: value }),
      }),
    videoPlayer: () =>
      showOptions({
        title: t("home.settings.video_player.title"),
        options: videoPlayerOptions,
        onSelect: (value) => updateSettings({ videoPlayer: value }),
      }),
    defaultBitrate: () =>
      showOptions({
        title: t("home.settings.other.default_quality"),
        options: bitrateOptions(t, settings.defaultBitrate),
        onSelect: (value) => updateSettings({ defaultBitrate: value }),
      }),
    stillWatching: () =>
      showOptions({
        title: t("home.settings.other.still_watching"),
        options: stillWatchingOptions,
        onSelect: (value) => updateSettings({ stillWatchingPreset: value }),
      }),
    audioLanguage: () =>
      showOptions({
        title: t("home.settings.audio.language"),
        options: audioLanguageOptions,
        onSelect: (value) =>
          updateMediaSettings({ defaultAudioLanguage: value }),
      }),
    audioTranscodeMode: () =>
      showOptions({
        title: t("home.settings.audio.transcode_mode.title"),
        options: audioTranscodeModeOptions,
        onSelect: (value) => updateSettings({ audioTranscodeMode: value }),
      }),
    subtitleLanguage: () =>
      showOptions({
        title: t("home.settings.subtitles.language"),
        options: subtitleLanguageOptions,
        onSelect: (value) =>
          updateMediaSettings({ defaultSubtitleLanguage: value }),
      }),
    subtitleMode: () =>
      showOptions({
        title: t("home.settings.subtitles.subtitle_mode"),
        options: subtitleModeOptions,
        onSelect: (value) => updateMediaSettings({ subtitleMode: value }),
      }),
    subtitleFont: () =>
      showOptions({
        title: t("home.settings.subtitles.subtitle_font"),
        options: fontOptions,
        onSelect: (value) => updateSettings({ subtitleFont: value }),
      }),
    subtitleColor: () =>
      showOptions({
        title: t("home.settings.subtitles.subtitle_color"),
        options: subtitleColorOptions,
        onSelect: (value) => updateSettings({ subtitleColor: value }),
      }),
    subtitleAlignX: () =>
      showOptions({
        title: t("home.settings.subtitles.subtitle_align_x"),
        options: alignXOptions,
        onSelect: (value) =>
          updateSettings({
            subtitleAlignX: value as "left" | "center" | "right",
          }),
      }),
    subtitleAlignY: () =>
      showOptions({
        title: t("home.settings.subtitles.subtitle_align_y"),
        options: alignYOptions,
        onSelect: (value) =>
          updateSettings({
            subtitleAlignY: value as "top" | "center" | "bottom",
          }),
      }),
    mpvCacheEnabled: () =>
      showOptions({
        title: t("home.settings.buffer.cache_mode"),
        options: cacheModeOptions,
        onSelect: (value) => updateSettings({ mpvCacheEnabled: value }),
      }),
    mpvVoDriver: () =>
      showOptions({
        title: t("home.settings.vo_driver.vo_mode"),
        options: voDriverOptions,
        onSelect: (value) => updateSettings({ mpvVoDriver: value }),
      }),
    ...Object.fromEntries(
      SEGMENT_SKIP_ROWS.map((row) => [
        row.key,
        () => {
          if (pluginSettings?.[row.key]?.locked) return;
          const current = (settings[row.key] ?? "ask") as SegmentSkipMode;
          showOptions({
            title: t(`home.settings.other.${row.labelKey}`),
            options: buildSegmentSkipOptions(current),
            onSelect: (value) => updateSettings({ [row.key]: value }),
          });
        },
      ]),
    ),
    typographyScale: () =>
      showOptions({
        title: t("home.settings.appearance.display_size"),
        options: typographyScaleOptions,
        onSelect: (value) => updateSettings({ tvTypographyScale: value }),
      }),
    language: () =>
      showOptions({
        title: t("home.settings.languages.app_language"),
        options: languageOptions,
        onSelect: (value) => updateSettings({ preferedLanguage: value }),
      }),
    clearCache: () => void handleClearCache(),
    logout: () => logout(),
  };

  // The row dispatchers stay referentially stable and read the latest
  // closures and settings through this ref, so memoized rows can keep them.
  const latest = useRef({
    settings,
    updateSettings,
    updateMediaSettings,
    pressHandlers,
  });
  latest.current = {
    settings,
    updateSettings,
    updateMediaSettings,
    pressHandlers,
  };

  const handlers = useMemo<TVSettingsHandlers>(
    () => ({
      onPress: (id) => latest.current.pressHandlers[id]?.(),
      onToggle: (setting, media, value) => {
        const update = media
          ? latest.current.updateMediaSettings
          : latest.current.updateSettings;
        update({ [setting]: value } as Partial<Settings>);
      },
      onStep: (item: TVSettingsStepperItem, delta) => {
        const current =
          (latest.current.settings[item.setting] as number | undefined) ??
          item.value;
        const step = item.step * delta;
        const clamped = Math.min(item.max, Math.max(item.min, current + step));
        const next = item.precision
          ? Number(clamped.toFixed(item.precision))
          : clamped;
        latest.current.updateSettings({
          [item.setting]: next,
        } as Partial<Settings>);
      },
      onCommitApiKey: (text) =>
        latest.current.updateSettings({ openSubtitlesApiKey: text }),
    }),
    [],
  );

  // The screen's rows as data. Rebuilt on every render — building ~70 plain
  // objects is cheap next to mounting rows — and the memoized rows re-render
  // only for descriptors whose fields actually changed.
  const items: TVSettingsItem[] = [
    { kind: "title", id: "title", title: t("home.settings.settings_title") },

    {
      kind: "header",
      id: "account",
      title: t("home.settings.switch_user.account"),
    },
    {
      kind: "option",
      id: "switchUser",
      label: t("home.settings.switch_user.switch_user"),
      value: user?.Name || "-",
      disabled: !hasOtherAccounts,
    },

    ...(syncPlayAvailable
      ? [
          {
            kind: "header",
            id: "syncplay",
            title: t("syncplay.title"),
          } as const,
          {
            kind: "toggle",
            id: "syncPlayIgnoreWait",
            label: t("syncplay.ignore_wait"),
            setting: "syncPlayIgnoreWait",
            value: settings.syncPlayIgnoreWait,
          } as const,
        ]
      : []),

    {
      kind: "header",
      id: "security",
      title: t("home.settings.security.title"),
    },
    {
      kind: "option",
      id: "inactivityTimeout",
      label: t("home.settings.security.inactivity_timeout.title"),
      setting: "inactivityTimeout",
      value: selectedLabel(
        inactivityTimeoutOptions,
        t("home.settings.security.inactivity_timeout.disabled"),
      ),
    },

    {
      kind: "header",
      id: "videoPlayerSection",
      title: t("home.settings.video_player.title"),
    },

    // Engine selector — Android TV only
    ...(isAndroidTv
      ? ([
          {
            kind: "option",
            id: "videoPlayer",
            label: t("home.settings.video_player.title"),
            setting: "videoPlayer",
            value: selectedLabel(videoPlayerOptions, "MPV"),
            disabledByAdmin: pluginSettings?.videoPlayer?.locked,
          },
          {
            kind: "note",
            id: "videoPlayerNote",
            text: isMpv
              ? t("home.settings.video_player.mpv_note")
              : t("home.settings.video_player.exoplayer_note"),
            variant: "note",
          },
        ] as const)
      : []),

    // Native tvOS player — Apple TV on tvOS 26+, default on
    ...(isNativePlayerSupportedTV
      ? ([
          {
            kind: "toggle",
            id: "nativeVideoPlayerTV",
            label: t("home.settings.video_player.native_tv"),
            setting: "nativeVideoPlayerTV",
            value: settings.nativeVideoPlayerTV,
            disabledByAdmin: pluginSettings?.nativeVideoPlayerTV?.locked,
          },
          {
            kind: "note",
            id: "nativeVideoPlayerTVNote",
            text: t("home.settings.video_player.native_tv_note"),
            variant: "note",
          },
        ] as const)
      : []),

    // Native Android TV player opt-in — Android TV, default off
    ...(isAndroidTv
      ? ([
          {
            kind: "toggle",
            id: "nativeVideoPlayerAndroidTV",
            label: t("home.settings.video_player.native_tv"),
            setting: "nativeVideoPlayerAndroidTV",
            value: settings.nativeVideoPlayerAndroidTV === true,
            disabledByAdmin: pluginSettings?.nativeVideoPlayerAndroidTV?.locked,
          },
          {
            kind: "note",
            id: "nativeVideoPlayerAndroidTVNote",
            text: t("home.settings.video_player.native_android_tv_note"),
            variant: "note",
          },
        ] as const)
      : []),

    {
      kind: "option",
      id: "defaultBitrate",
      label: t("home.settings.other.default_quality"),
      setting: "defaultBitrate",
      value: settings.defaultBitrate
        ? bitrateLabel(t, settings.defaultBitrate)
        : "",
      disabledByAdmin: pluginSettings?.defaultBitrate?.locked,
    },

    { kind: "autoQuality", id: "autoQuality" },

    // Refresh-rate matching — native Android TV player only (the JS route
    // reads no contentFrameRate), default off: the display mode switch is
    // non-seamless on most panels, a brief black flash on frame-rate changes.
    ...(isAndroidTv && isNativeChromeActive(settings)
      ? ([
          {
            kind: "toggle",
            id: "matchRefreshRate",
            label: t("home.settings.video_player.match_refresh_rate"),
            setting: "matchRefreshRate",
            value: settings.matchRefreshRate === true,
            disabledByAdmin: pluginSettings?.matchRefreshRate?.locked,
          },
          {
            kind: "note",
            id: "matchRefreshRateNote",
            text: t("home.settings.video_player.match_refresh_rate_note"),
            variant: "note",
          },
        ] as const)
      : []),

    {
      kind: "toggle",
      id: "showResumeDialog",
      label: t("home.settings.other.resume_dialog"),
      setting: "showResumeDialog",
      value: settings.showResumeDialog,
      disabledByAdmin: pluginSettings?.showResumeDialog?.locked,
    },
    {
      kind: "toggle",
      id: "confirmBeforeStoppingPlayback",
      label: t("home.settings.other.confirm_before_stopping_playback"),
      setting: "confirmBeforeStoppingPlayback",
      value: settings.confirmBeforeStoppingPlayback,
      disabledByAdmin: pluginSettings?.confirmBeforeStoppingPlayback?.locked,
    },

    // Only the native TV players ask "Still watching?", and only instead of
    // an autoplay
    ...(isNativeChromeActive(settings) && settings.autoPlayNextEpisode
      ? ([
          {
            kind: "option",
            id: "stillWatching",
            label: t("home.settings.other.still_watching"),
            setting: "stillWatchingPreset",
            value: stillWatchingPresetLabel(t, settings.stillWatchingPreset),
            disabledByAdmin: pluginSettings?.stillWatchingPreset?.locked,
          },
        ] as const)
      : []),

    {
      kind: "header",
      id: "audio",
      title: t("home.settings.audio.audio_title"),
    },
    {
      kind: "option",
      id: "audioLanguage",
      label: t("home.settings.audio.audio_language"),
      setting: "defaultAudioLanguage",
      value: selectedLabel(audioLanguageOptions, t("home.settings.audio.none")),
      disabledByAdmin: pluginSettings?.defaultAudioLanguage?.locked,
      disabled: !isReady,
    },
    {
      kind: "toggle",
      id: "playDefaultAudioTrack",
      label: t("home.settings.audio.play_default_audio_track"),
      setting: "playDefaultAudioTrack",
      media: true,
      value: settings.playDefaultAudioTrack,
      disabledByAdmin: pluginSettings?.playDefaultAudioTrack?.locked,
    },
    {
      kind: "toggle",
      id: "rememberAudioSelections",
      label: t("home.settings.audio.set_audio_track"),
      setting: "rememberAudioSelections",
      media: true,
      value: settings.rememberAudioSelections,
      disabledByAdmin: pluginSettings?.rememberAudioSelections?.locked,
    },
    {
      kind: "option",
      id: "audioTranscodeMode",
      label: t("home.settings.audio.transcode_mode.title"),
      setting: "audioTranscodeMode",
      value: selectedLabel(
        audioTranscodeModeOptions,
        t("home.settings.audio.transcode_mode.auto"),
      ),
      disabledByAdmin: pluginSettings?.audioTranscodeMode?.locked,
    },

    {
      kind: "header",
      id: "subtitles",
      title: t("home.settings.subtitles.subtitle_title"),
    },
    {
      kind: "option",
      id: "subtitleLanguage",
      label: t("home.settings.subtitles.subtitle_language"),
      setting: "defaultSubtitleLanguage",
      value: selectedLabel(
        subtitleLanguageOptions,
        t("home.settings.subtitles.none"),
      ),
      disabledByAdmin: pluginSettings?.defaultSubtitleLanguage?.locked,
    },
    {
      kind: "option",
      id: "subtitleMode",
      label: t("home.settings.subtitles.subtitle_mode"),
      setting: "subtitleMode",
      value: selectedLabel(
        subtitleModeOptions,
        t("home.settings.subtitles.modes.Default"),
      ),
      disabledByAdmin: pluginSettings?.subtitleMode?.locked,
    },
    {
      kind: "toggle",
      id: "rememberSubtitleSelections",
      label: t("home.settings.subtitles.set_subtitle_track"),
      setting: "rememberSubtitleSelections",
      media: true,
      value: settings.rememberSubtitleSelections,
      disabledByAdmin: pluginSettings?.rememberSubtitleSelections?.locked,
    },

    {
      kind: "header",
      id: "subtitleAppearance",
      title: t("home.settings.subtitles.subtitle_appearance_title"),
    },
    {
      kind: "option",
      id: "subtitleFont",
      label: t("home.settings.subtitles.subtitle_font"),
      setting: "subtitleFont",
      value: selectedLabel(
        fontOptions,
        t("home.settings.subtitles.fonts.system"),
      ),
      disabledByAdmin: pluginSettings?.subtitleFont?.locked,
    },
    {
      kind: "option",
      id: "subtitleColor",
      label: t("home.settings.subtitles.subtitle_color"),
      setting: "subtitleColor",
      value: selectedLabel(
        subtitleColorOptions,
        t("home.settings.subtitles.colors.white"),
      ),
      disabledByAdmin: pluginSettings?.subtitleColor?.locked,
    },
    {
      kind: "toggle",
      id: "subtitlesOnMute",
      label: t("home.settings.subtitles.subtitles_on_mute"),
      setting: "subtitlesOnMute",
      value: settings.subtitlesOnMute,
      disabled: pluginSettings?.subtitlesOnMute?.locked,
    },
    ...(settings.subtitlesOnMute
      ? ([
          {
            kind: "toggle",
            id: "subtitlesOnMuteAllowRestart",
            label: t("home.settings.subtitles.subtitles_on_mute_allow_restart"),
            setting: "subtitlesOnMuteAllowRestart",
            value: settings.subtitlesOnMuteAllowRestart,
            disabled: pluginSettings?.subtitlesOnMuteAllowRestart?.locked,
          },
        ] as const)
      : []),
    {
      kind: "stepper",
      id: "subtitleSize",
      label: t("home.settings.subtitles.subtitle_size"),
      setting: "subtitleSize",
      value: settings.subtitleSize,
      min: 0.1,
      max: 3.0,
      step: 0.1,
      precision: 1,
      format: "multiplier",
      disabledByAdmin: pluginSettings?.subtitleSize?.locked,
    },
    {
      kind: "stepper",
      id: "subtitleMarginY",
      label: t("home.settings.subtitles.subtitle_margin_y"),
      setting: "subtitleMarginY",
      value: settings.subtitleMarginY ?? defaultValues.subtitleMarginY ?? 0,
      min: -100,
      max: 100,
      step: 5,
      disabledByAdmin: pluginSettings?.subtitleMarginY?.locked,
    },
    // ExoPlayer follows authored cue alignment; the horizontal pick is hidden
    // on it.
    ...(isMpv
      ? ([
          {
            kind: "option",
            id: "subtitleAlignX",
            label: t("home.settings.subtitles.subtitle_align_x"),
            setting: "subtitleAlignX",
            value: selectedLabel(
              alignXOptions,
              t("home.settings.subtitles.align.center"),
            ),
            disabledByAdmin: pluginSettings?.subtitleAlignX?.locked,
          },
        ] as const)
      : []),
    {
      kind: "option",
      id: "subtitleAlignY",
      label: t("home.settings.subtitles.subtitle_align_y"),
      setting: "subtitleAlignY",
      value: selectedLabel(
        alignYOptions,
        t("home.settings.subtitles.align.bottom"),
      ),
      disabledByAdmin: pluginSettings?.subtitleAlignY?.locked,
    },
    {
      kind: "toggle",
      id: "subtitleBackground",
      label: t("home.settings.subtitles.subtitle_background"),
      setting: "subtitleBackground",
      value: settings.subtitleBackground,
      disabledByAdmin: pluginSettings?.subtitleBackground?.locked,
    },
    ...(settings.subtitleBackground
      ? ([
          {
            kind: "stepper",
            id: "subtitleBackgroundOpacity",
            label: t("home.settings.subtitles.subtitle_background_opacity"),
            setting: "subtitleBackgroundOpacity",
            value: settings.subtitleBackgroundOpacity ?? 60,
            min: 0,
            max: 100,
            step: 5,
            format: "percent",
            disabledByAdmin: pluginSettings?.subtitleBackgroundOpacity?.locked,
          },
        ] as const)
      : []),
    ...(settings.subtitleBackground && isMpv
      ? ([
          {
            kind: "stepper",
            id: "subtitleBackgroundPadding",
            label: t("home.settings.subtitles.subtitle_background_padding"),
            setting: "subtitleBackgroundPadding",
            value: settings.subtitleBackgroundPadding ?? 8,
            min: 0,
            max: 30,
            step: 1,
            disabledByAdmin: pluginSettings?.subtitleBackgroundPadding?.locked,
          },
        ] as const)
      : []),

    {
      kind: "header",
      id: "openSubtitles",
      title:
        t("home.settings.subtitles.opensubtitles_title") || "OpenSubtitles",
    },
    {
      kind: "note",
      id: "openSubtitlesHint",
      text:
        t("home.settings.subtitles.opensubtitles_hint") ||
        "Enter your OpenSubtitles API key to enable client-side subtitle search as a fallback when your Jellyfin server doesn't have a subtitle provider configured.",
      variant: "hint",
    },
    {
      kind: "apiKey",
      id: "openSubtitlesApiKey",
      setting: "openSubtitlesApiKey",
      label: t("home.settings.subtitles.opensubtitles_api_key") || "API Key",
      placeholder:
        t("home.settings.subtitles.opensubtitles_api_key_placeholder") ||
        "Enter API key...",
      value: settings.openSubtitlesApiKey || "",
    },
    {
      kind: "note",
      id: "openSubtitlesGetKey",
      text:
        t("home.settings.subtitles.opensubtitles_get_key") ||
        "Get your free API key at opensubtitles.com/en/consumers",
      variant: "foot",
    },

    // Buffer + video output sections — MPV only. The buffer knobs steer
    // mpv's demuxer cache and vo gpu-next/gpu is a libmpv concept; ExoPlayer
    // derives its LoadControl internally, so with it selected these settings
    // would be dead, and a stale value could imply it still steers playback.
    ...(isMpv
      ? ([
          {
            kind: "header",
            id: "buffer",
            title: t("home.settings.buffer.title"),
          },
          {
            kind: "option",
            id: "mpvCacheEnabled",
            label: t("home.settings.buffer.cache_mode"),
            setting: "mpvCacheEnabled",
            value: selectedLabel(
              cacheModeOptions,
              t("home.settings.buffer.cache_auto"),
            ),
          },
          ...(shouldShowMpvVoDriverSetting(isMpv)
            ? ([
                {
                  kind: "header",
                  id: "voDriver",
                  title: t("home.settings.vo_driver.title"),
                },
                {
                  kind: "option",
                  id: "mpvVoDriver",
                  label: t("home.settings.vo_driver.vo_mode"),
                  setting: "mpvVoDriver",
                  value: selectedLabel(
                    voDriverOptions,
                    t("home.settings.vo_driver.gpu_next"),
                  ),
                },
              ] as const)
            : []),
          {
            kind: "stepper",
            id: "mpvCacheSeconds",
            label: t("home.settings.buffer.buffer_duration"),
            setting: "mpvCacheSeconds",
            value: settings.mpvCacheSeconds ?? 10,
            min: 5,
            max: 120,
            step: 5,
            format: "seconds",
          },
          {
            kind: "stepper",
            id: "mpvDemuxerMaxBytes",
            label: t("home.settings.buffer.max_cache_size"),
            setting: "mpvDemuxerMaxBytes",
            value: settings.mpvDemuxerMaxBytes ?? 150,
            min: 50,
            max: 500,
            step: 25,
            format: "megabytes",
          },
          {
            kind: "stepper",
            id: "mpvDemuxerMaxBackBytes",
            label: t("home.settings.buffer.max_backward_cache"),
            setting: "mpvDemuxerMaxBackBytes",
            value: settings.mpvDemuxerMaxBackBytes ?? 50,
            min: 25,
            max: 200,
            step: 25,
            format: "megabytes",
          },
        ] as const)
      : []),

    {
      kind: "header",
      id: "segmentSkip",
      title: t("home.settings.other.segment_skip_settings"),
    },
    ...SEGMENT_SKIP_ROWS.map(
      (row): TVSettingsItem => ({
        kind: "option",
        id: row.key,
        label: t(`home.settings.other.${row.labelKey}`),
        setting: row.key,
        value: segmentSkipModeLabel(
          (settings[row.key] ?? "ask") as SegmentSkipMode,
        ),
        disabledByAdmin: pluginSettings?.[row.key]?.locked ?? false,
      }),
    ),

    {
      kind: "header",
      id: "appearance",
      title: t("home.settings.appearance.title"),
    },
    {
      kind: "option",
      id: "typographyScale",
      label: t("home.settings.appearance.display_size"),
      setting: "tvTypographyScale",
      value: selectedLabel(
        typographyScaleOptions,
        t("home.settings.appearance.display_size_default"),
      ),
    },
    {
      kind: "option",
      id: "language",
      label: t("home.settings.languages.app_language"),
      setting: "preferedLanguage",
      value: currentLanguage
        ? (APP_LANGUAGES.find((l) => l.value === currentLanguage)?.label ??
          t("home.settings.languages.system"))
        : t("home.settings.languages.system"),
    },
    {
      kind: "toggle",
      id: "mergeNextUpAndContinueWatching",
      label: t("home.settings.appearance.merge_next_up_continue_watching"),
      setting: "mergeNextUpAndContinueWatching",
      value: settings.mergeNextUpAndContinueWatching,
    },
    {
      kind: "toggle",
      id: "showUpcomingOnHome",
      label: t("home.settings.appearance.show_upcoming_on_home"),
      setting: "showUpcomingOnHome",
      value: settings.showUpcomingOnHome,
    },
    {
      kind: "toggle",
      id: "useEpisodeImagesForNextUp",
      label: t("home.settings.appearance.use_episode_images_next_up"),
      setting: "useEpisodeImagesForNextUp",
      value: settings.useEpisodeImagesForNextUp,
    },
    {
      kind: "toggle",
      id: "showHomeBackdrop",
      label: t("home.settings.appearance.show_home_backdrop"),
      setting: "showHomeBackdrop",
      value: settings.showHomeBackdrop,
    },
    {
      kind: "toggle",
      id: "showHeroCarousel",
      label: t("home.settings.appearance.show_hero_carousel"),
      setting: "showHeroCarousel",
      value: settings.showHeroCarousel,
      disabledByAdmin: pluginSettings?.showHeroCarousel?.locked,
    },
    {
      kind: "toggle",
      id: "showSeriesPosterOnEpisode",
      label: t("home.settings.appearance.show_series_poster_on_episode"),
      setting: "showSeriesPosterOnEpisode",
      value: settings.showSeriesPosterOnEpisode,
    },
    {
      kind: "toggle",
      id: "tvThemeMusicEnabled",
      label: t("home.settings.appearance.theme_music"),
      setting: "tvThemeMusicEnabled",
      value: settings.tvThemeMusicEnabled,
    },

    // Plugins — lookups the client makes directly, without going through
    // Jellyfin.
    {
      kind: "header",
      id: "plugins",
      title: t("home.settings.plugins.plugins_title"),
    },
    {
      kind: "toggle",
      id: "wikidataAwardsEnabled",
      label: t("home.settings.plugins.wikidata_awards"),
      setting: "wikidataAwardsEnabled",
      value: settings.wikidataAwardsEnabled,
    },
    {
      kind: "toggle",
      id: "openSubtitlesEnabled",
      label: t("home.settings.plugins.opensubtitles_enabled"),
      setting: "openSubtitlesEnabled",
      value: settings.openSubtitlesEnabled,
    },
    {
      kind: "toggle",
      id: "sentryEnabled",
      label: t("home.settings.plugins.crash_reports"),
      setting: "sentryEnabled",
      value: settings.sentryEnabled,
      disabledByAdmin: pluginSettings?.sentryEnabled?.locked === true,
    },

    // Custom proxy auth headers for Jellyfin and each integration
    {
      kind: "customHeaders",
      id: "customHeaders",
      serverUrl: storage.getString("serverUrl"),
    },

    {
      kind: "header",
      id: "storage",
      title: t("home.settings.storage.storage_title"),
    },
    {
      kind: "option",
      id: "clearCache",
      label: t("home.settings.storage.clear_all_cache"),
      value: "",
    },

    {
      kind: "header",
      id: "userInfo",
      title: t("home.settings.user_info.user_info_title"),
    },
    {
      kind: "info",
      id: "infoUser",
      label: t("home.settings.user_info.user"),
      value: user?.Name || "-",
    },
    {
      kind: "info",
      id: "infoServer",
      label: t("home.settings.user_info.server"),
      value: api?.basePath || "-",
    },

    { kind: "logout", id: "logout" },
  ];

  const renderItem = useCallback(
    ({ item }: { item: TVSettingsItem }) => (
      <TVSettingsListItem
        item={item}
        handlers={handlers}
        disabled={isAnyModalOpen}
        ref={item.id === "switchUser" ? switchUserRowRef : undefined}
      />
    ),
    [handlers, isAnyModalOpen],
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#000000" }}>
      <TVBelowTabBar>
        <FlatList
          style={{ flex: 1 }}
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={{
            paddingTop: contentTop,
            paddingBottom: insets.bottom + 60,
            paddingHorizontal: insets.left + TVPadding.horizontal,
          }}
          showsVerticalScrollIndicator={false}
          // Off screen rows still hold their views once mounted: clipping
          // them would drop the focused row and strand the focus.
          removeClippedSubviews={false}
          initialNumToRender={15}
        />
      </TVBelowTabBar>

      {/* PIN Entry Modal */}
      <TVPINEntryModal
        visible={pinModalVisible}
        onClose={() => {
          setPinModalVisible(false);
          setSelectedAccount(null);
          setSelectedServer(null);
        }}
        onSuccess={handlePinSuccess}
        onForgotPIN={() => {
          setPinModalVisible(false);
          setSelectedAccount(null);
          setSelectedServer(null);
        }}
        serverUrl={selectedServer?.address || ""}
        userId={selectedAccount?.userId || ""}
        username={selectedAccount?.username || ""}
      />

      {/* Password Entry Modal */}
      <TVPasswordEntryModal
        visible={passwordModalVisible}
        onClose={() => {
          setPasswordModalVisible(false);
          setSelectedAccount(null);
          setSelectedServer(null);
        }}
        onSubmit={handlePasswordSubmit}
        username={selectedAccount?.username || ""}
      />
    </View>
  );
}
