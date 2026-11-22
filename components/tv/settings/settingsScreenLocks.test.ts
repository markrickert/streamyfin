import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * The TV settings screen shows a setting the server locked as locked only when its
 * control gets disabledByAdmin. Without it the control looks free, and pressing it
 * does nothing, since updateSettings drops a locked key.
 */
const SCREEN = path.join(
  __dirname,
  "../../../app/(auth)/(tabs)/(more)/settings.tv.tsx",
);

/**
 * Settings the plugin can lock whose control on this screen shows no lock yet. They
 * predate this test, so the list may shrink but never grow.
 */
const WITHOUT_LOCK = [
  "inactivityTimeout",
  "mergeNextUpAndContinueWatching",
  "mpvCacheEnabled",
  "mpvCacheSeconds",
  "mpvDemuxerMaxBackBytes",
  "mpvDemuxerMaxBytes",
  "mpvVoDriver",
  "openSubtitlesApiKey",
  "openSubtitlesEnabled",
  "preferedLanguage",
  "showHomeBackdrop",
  "showSeriesPosterOnEpisode",
  "showUpcomingOnHome",
  "subtitlesOnMute",
  "subtitlesOnMuteAllowRestart",
  "syncPlayIgnoreWait",
  "tvThemeMusicEnabled",
  "tvTypographyScale",
  "useEpisodeImagesForNextUp",
  "wikidataAwardsEnabled",
];

interface Control {
  keys: string[];
  lock?: string;
}

/**
 * Each settings descriptor on the screen, with the settings its actions write
 * and the lock its props show. The screen renders the descriptors through one
 * keyed switch, so the writes no longer sit in the control's opening tag.
 */
const controls = (source: string): Control[] => {
  const entriesStart = source.indexOf("const entries: SettingEntry[]");
  const entriesEnd = source.indexOf("const committedEntries");
  if (entriesStart === -1 || entriesEnd === -1) {
    throw new Error("settings.tv.tsx entries not found");
  }
  const entries = source.slice(entriesStart, entriesEnd);
  const starts = [
    ...entries.matchAll(/kind: "(?:option|toggle|stepper|input)"/g),
  ].map((match) => match.index ?? 0);

  return starts.map((start, index) => {
    const descriptor = entries.slice(
      start,
      starts[index + 1] ?? entries.length,
    );
    return {
      // The audio and subtitle choices write through updateMediaSettings.
      keys: [
        ...descriptor.matchAll(
          /\b(?:updateSettings|updateMediaSettings)\(\{\s*(\w+)/g,
        ),
      ].map((write) => write[1]),
      lock: descriptor.match(/disabledByAdmin:\s*([^,\n]+)/)?.[1],
    };
  });
};

describe("the TV settings screen", () => {
  const writing = controls(readFileSync(SCREEN, "utf8")).filter(
    (control) => control.keys.length > 0,
  );

  it("finds the controls that write a setting", () => {
    expect(writing.length).toBeGreaterThan(WITHOUT_LOCK.length);
  });

  it("shows the lock of every setting it writes, apart from the known ones", () => {
    const unlocked = writing
      .flatMap((control) =>
        control.keys.filter(
          (key) => !control.lock?.includes(`pluginSettings?.${key}?.locked`),
        ),
      )
      .filter((key) => !WITHOUT_LOCK.includes(key));

    expect(unlocked).toEqual([]);
  });

  it("keeps no known one that shows its lock by now", () => {
    const stillUnlocked = new Set(
      writing
        .filter((control) => control.lock === undefined)
        .flatMap((control) => control.keys),
    );

    expect(WITHOUT_LOCK.filter((key) => !stillUnlocked.has(key))).toEqual([]);
  });
});
