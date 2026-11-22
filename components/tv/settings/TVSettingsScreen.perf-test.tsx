import { fireEvent, screen } from "@testing-library/react-native";
import { measureRenders } from "reassure";
import SettingsTV from "@/app/(auth)/(tabs)/(more)/settings.tv";
import { JotaiQueryWrapper } from "@/test-utils/queryWrapper";

/**
 * Covers `app/(auth)/(tabs)/(more)/settings.tv.tsx`: mounting the TV settings
 * tab and the re-render each settings write costs.
 */

jest.mock("@/providers/JellyfinProvider", () => ({
  ...jest.requireActual("@/test-utils/jellyfinProvider").jellyfinProviderModule,
  cacheVersionAtom: jest.requireActual("jotai").atom(0),
  useJellyfin: () => ({ logout: jest.fn() }),
}));
jest.mock("@/providers/SyncPlayProvider", () => ({
  useSyncPlay: () => ({ available: true }),
}));
jest.mock("@/providers/AudioStorage", () => ({ clearCache: jest.fn() }));
jest.mock("@/components/login/TVPINEntryModal", () => ({
  TVPINEntryModal: () => null,
}));
jest.mock("@/components/login/TVPasswordEntryModal", () => ({
  TVPasswordEntryModal: () => null,
}));
jest.mock("@/hooks/useTVUserSwitchModal", () => ({
  useTVUserSwitchModal: () => ({ showUserSwitchModal: jest.fn() }),
}));
jest.mock("@/utils/secureCredentials", () => ({
  getPreviousServers: () => [],
}));
jest.mock("@/utils/topshelf/cache", () => ({
  clearTopShelfCacheSafely: jest.fn(),
}));
// The screen only reads its bitrate table builder. The component itself pulls
// in the bottom-sheet dropdown, whose cost is not the screen's.
jest.mock("@/components/BitrateSelector", () => ({
  bitrateOptions: () => [],
}));

test("toggling settings re-renders the TV settings tab", async () => {
  await measureRenders(<SettingsTV />, {
    wrapper: JotaiQueryWrapper,
    scenario: async () => {
      // Rows inside the list's first render batch: the screen virtualizes, so
      // the far rows are not mounted in Jest. Each is flipped off and back on.
      for (const label of [
        "Don't wait for this device",
        "Adapt during playback",
        "Ask to resume or start over",
        "Confirm before stopping playback",
        "Don't wait for this device",
        "Adapt during playback",
        "Ask to resume or start over",
        "Confirm before stopping playback",
      ]) {
        await fireEvent.press(await screen.findByText(label));
      }
    },
  });
});
