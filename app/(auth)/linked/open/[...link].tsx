// The screen a provider-ID link lands on when the running app shows a screen
// outside the link tabs (TV settings, a player): it opens over the whole app
// and replaces itself with a title page from ../(home), so Back returns to that
// screen. utils/providerLinks/linkRoute.ts sends links here; the shared
// group's open/[...link] has the rest. Covered by
// components/providerLinks/providerLinkNavigation.test.tsx.
import { useLocalSearchParams } from "expo-router";
import { ProviderLinkResolver } from "@/components/providerLinks/ProviderLinkResolver";

export default function RootProviderLinkScreen() {
  const { link } = useLocalSearchParams<{ link?: string[] | string }>();
  return <ProviderLinkResolver link={link} />;
}
