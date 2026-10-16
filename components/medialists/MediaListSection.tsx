import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import {
  type QueryFunction,
  type QueryKey,
  useQuery,
} from "@tanstack/react-query";
import { useAtom } from "jotai";
import { useCallback } from "react";
import { View, type ViewProps } from "react-native";
import { InfiniteScrollingCollectionList } from "@/components/home/InfiniteScrollingCollectionList";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";

const PAGE_SIZE = 8;

interface Props extends ViewProps {
  queryKey: QueryKey;
  queryFn: QueryFunction<BaseItemDto>;
  scrollY?: number;
  enableLazyLoading?: boolean;
}

/**
 * A home row for a server-defined media list: one query to resolve the
 * collection, then its children paged into the standard card row.
 */
export const MediaListSection: React.FC<Props> = ({
  queryFn,
  queryKey,
  scrollY: _scrollY,
  enableLazyLoading: _enableLazyLoading,
  ...props
}) => {
  const [api] = useAtom(apiAtom);
  const [user] = useAtom(userAtom);

  const { data: collection } = useQuery({
    queryKey,
    queryFn,
    staleTime: 60 * 1000, // 1 minute
  });

  const collectionId = collection?.Id;

  const fetchItems = useCallback(
    async ({ pageParam }: { pageParam: number }): Promise<BaseItemDto[]> => {
      if (!api || !user?.Id || !collectionId) return [];

      const response = await getItemsApi(api).getItems({
        userId: user.Id,
        parentId: collectionId,
        startIndex: pageParam,
        limit: PAGE_SIZE,
      });

      return response.data.Items ?? [];
    },
    [api, user?.Id, collectionId],
  );

  if (!collection) return null;

  return (
    <View {...props}>
      <InfiniteScrollingCollectionList
        title={collection.Name}
        queryKey={["media-list", collectionId ?? ""]}
        queryFn={fetchItems}
        pageSize={PAGE_SIZE}
      />
    </View>
  );
};
