import { FlashList } from "@shopify/flash-list";
import { useAtom } from "jotai";
import type React from "react";
import type { PropsWithChildren } from "react";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { Text } from "../common/Text";

type SearchItemWrapperProps<T> = {
  items?: T[];
  renderItem: (item: any) => React.ReactElement | null;
  header?: string;
  onEndReached?: (() => void) | null | undefined;
  keyExtractor?: (item: T, index: number) => string;
};

export const SearchItemWrapper = <T,>({
  items,
  renderItem,
  header,
  onEndReached,
  keyExtractor = (item: any, index) =>
    item?.Id ?? (item?.id != null ? String(item.id) : String(index)),
}: PropsWithChildren<SearchItemWrapperProps<T>>) => {
  const [_api] = useAtom(apiAtom);
  const [_user] = useAtom(userAtom);

  if (!items || items.length === 0) return null;

  return (
    <>
      <Text className='font-bold text-lg px-4 mb-2'>{header}</Text>
      <FlashList
        horizontal
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: 8,
        }}
        showsHorizontalScrollIndicator={false}
        keyExtractor={keyExtractor}
        data={items}
        onEndReachedThreshold={1}
        onEndReached={onEndReached}
        renderItem={({ item }) => (item ? renderItem(item) : null)}
      />
    </>
  );
};
