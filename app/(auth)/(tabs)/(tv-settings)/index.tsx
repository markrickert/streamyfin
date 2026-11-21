import { useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import SettingsTV from "@/app/(auth)/(tabs)/(more)/settings.tv";
import { DeferredTabContent } from "@/components/tv/DeferredTabContent";
import { prefetchMediaPreferences } from "@/hooks/useMediaPreferences";
import { apiAtom } from "@/providers/JellyfinProvider";

// TV settings, which a phone build never shows: there Settings is in More.
// The page is a hundred rows and every setting's hook, so it waits for the
// first visit, behind a spinner, instead of rendering behind Home at launch.
// It also waits for the media preference queries: each answer arriving after
// the mount re-rendered the whole page, about 600 ms each on an Apple TV HD.
export default function TVSettingsScreen() {
  const queryClient = useQueryClient();
  const api = useAtomValue(apiAtom);
  return (
    <DeferredTabContent
      prepare={() => prefetchMediaPreferences(queryClient, api)}
    >
      <SettingsTV />
    </DeferredTabContent>
  );
}
