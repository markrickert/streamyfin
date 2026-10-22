import { useLocalSearchParams } from "expo-router";
import type React from "react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { Text } from "@/components/common/Text";
import { ItemContent } from "@/components/ItemContent";
import { useItemQuery } from "@/hooks/useItemQuery";
import { OfflineModeProvider } from "@/providers/OfflineModeProvider";
import { ITEM_PAGE_EXCLUDED_FIELDS } from "@/utils/jellyfin/itemFields";

const ItemContentSkeletonTV = Platform.isTV
  ? require("@/components/ItemContentSkeleton.tv").ItemContentSkeletonTV
  : null;

// Covered by components/item/ItemPage.test.tsx and ItemPage.perf-test.tsx,
// since a spec under app/ would become a route.
const Page: React.FC = () => {
  const { id } = useLocalSearchParams() as { id: string };
  const { t } = useTranslation();

  const { offline } = useLocalSearchParams() as { offline?: string };
  const isOffline = offline === "true";

  // Exclude MediaSources/MediaStreams from initial fetch for faster loading
  // (especially important for plugins like Gelato)
  const {
    data: item,
    isError,
    isLoading,
  } = useItemQuery(id, isOffline, undefined, ITEM_PAGE_EXCLUDED_FIELDS);

  // Lazily preload item with full media sources in background — never cache
  const { data: itemWithSources } = useItemQuery(id, isOffline, undefined, [], {
    gcTime: 0,
  });

  // On TV the first frame is only the skeleton, so the push is not held up by
  // mounting the whole content tree; the content follows once the screen is up.
  const [mounted, setMounted] = useState(!Platform.isTV);
  useEffect(() => {
    if (mounted) return;
    // The timeout keeps the content coming if the thread never goes idle.
    const handle = requestIdleCallback(() => setMounted(true), {
      timeout: 500,
    });
    return () => cancelIdleCallback(handle);
  }, [mounted]);
  const contentReady = !!item && mounted;

  const opacity = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => {
    return {
      opacity: opacity.value,
    };
  });

  // Fast fade out when item loads (no setTimeout delay)
  useEffect(() => {
    if (contentReady) {
      opacity.value = withTiming(0, { duration: 150 });
    } else {
      opacity.value = withTiming(1, { duration: 150 });
    }
  }, [contentReady, opacity]);

  if (isError)
    return (
      <View className='flex flex-col items-center justify-center h-screen w-screen'>
        <Text>{t("item_card.could_not_load_item")}</Text>
      </View>
    );

  return (
    <OfflineModeProvider isOffline={isOffline}>
      <View className='flex flex-1 relative'>
        {/* On TV the skeleton overlay below covers the wait, so the content
            mounts once there is an item to draw and the screen is up. */}
        {(!Platform.isTV || contentReady) && (
          <ItemContent
            item={item}
            itemWithSources={itemWithSources}
            isLoading={isLoading}
          />
        )}

        {/* Skeleton overlay - fades out when content loads */}
        {!contentReady && (
          <Animated.View
            pointerEvents={"none"}
            style={[animatedStyle]}
            className='absolute top-0 left-0 flex flex-col items-start h-screen w-screen z-50 bg-black'
          >
            {Platform.isTV && ItemContentSkeletonTV ? (
              <ItemContentSkeletonTV />
            ) : (
              <View style={{ paddingHorizontal: 16, width: "100%" }}>
                <View
                  style={{
                    height: 450,
                  }}
                  className='bg-transparent rounded-lg mb-4 w-full'
                />
                <View className='h-6 bg-neutral-900 rounded mb-4 w-14' />
                <View className='h-10 bg-neutral-900 rounded-lg mb-2 w-1/2' />
                <View className='h-3 bg-neutral-900 rounded mb-3 w-8' />
                <View className='flex flex-row space-x-1 mb-8'>
                  <View className='h-6 bg-neutral-900 rounded mb-3 w-14' />
                  <View className='h-6 bg-neutral-900 rounded mb-3 w-14' />
                  <View className='h-6 bg-neutral-900 rounded mb-3 w-14' />
                </View>
                <View className='h-3 bg-neutral-900 rounded w-2/3 mb-1' />
                <View className='h-10 bg-neutral-900 rounded-lg w-full mb-2' />
                <View className='h-12 bg-neutral-900 rounded-lg w-full mb-2' />
                <View className='h-24 bg-neutral-900 rounded-lg mb-1 w-full' />
              </View>
            )}
          </Animated.View>
        )}
      </View>
    </OfflineModeProvider>
  );
};

export default Page;
