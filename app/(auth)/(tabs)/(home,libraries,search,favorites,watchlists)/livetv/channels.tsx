import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getLiveTvApi } from "@jellyfin/sdk/lib/utils/api";
import { FlashList } from "@shopify/flash-list";
import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { useCallback } from "react";
import { FlatList, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ItemImage } from "@/components/common/ItemImage";
import { Text } from "@/components/common/Text";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";

export default function LiveTvChannelsPage() {
  const [api] = useAtom(apiAtom);
  const [user] = useAtom(userAtom);
  const _insets = useSafeAreaInsets();

  const { data: channels } = useQuery({
    queryKey: ["livetv", "channels"],
    queryFn: async () => {
      const res = await getLiveTvApi(api!).getLiveTvChannels({
        startIndex: 0,
        limit: 500,
        enableFavoriteSorting: true,
        userId: user?.Id,
        addCurrentProgram: false,
        enableUserData: false,
        enableImageTypes: ["Primary"],
      });
      return res.data;
    },
  });

  const renderChannel = useCallback(
    ({ item }: { item: BaseItemDto }) => (
      <View className='flex flex-row items-center px-4 mb-2'>
        <View className='w-22 mr-4 rounded-lg overflow-hidden'>
          <ItemImage
            style={{
              aspectRatio: "1/1",
              width: 60,
              borderRadius: 8,
            }}
            item={item}
          />
        </View>
        <Text className='font-bold'>{item.Name}</Text>
      </View>
    ),
    [],
  );

  return (
    <View className='flex flex-1'>
      {Platform.isTV ? (
        <FlatList
          data={channels?.Items}
          keyExtractor={(item) => item.Id!}
          removeClippedSubviews={false}
          renderItem={renderChannel}
        />
      ) : (
        <FlashList
          data={channels?.Items}
          keyExtractor={(item) => item.Id!}
          renderItem={renderChannel}
        />
      )}
    </View>
  );
}
