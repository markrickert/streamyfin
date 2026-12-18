// The screen a streamyfin://open/<provider>/<id> link lands on. It sits in the
// shared group so a link opened in a running app lands in the tab on screen,
// and in Home's stack, the first group, with Home's anchor under it on a cold
// launch. Over a signed-in screen outside these tabs the link goes to
// app/(auth)/linked/open/[...link].tsx instead. Link delivery is
// covered by utils/appLinking.test.ts, the screen by
// components/providerLinks/ProviderLinkResolver.test.tsx.
import { useLocalSearchParams } from "expo-router";
import { ProviderLinkResolver } from "@/components/providerLinks/ProviderLinkResolver";

export default function ProviderLinkScreen() {
  const { link } = useLocalSearchParams<{ link?: string[] | string }>();
  return <ProviderLinkResolver link={link} />;
}
