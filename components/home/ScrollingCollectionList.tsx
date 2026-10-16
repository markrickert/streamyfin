import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import {
  type QueryFunction,
  type QueryKey,
  useQuery,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { View, type ViewProps } from "react-native";
import { CardRow } from "@/components/cards/CardRow";
import { useSettings } from "@/utils/atoms/settings";

interface Props extends ViewProps {
  title?: string | null;
  orientation?: "horizontal" | "vertical";
  disabled?: boolean;
  queryKey: QueryKey;
  queryFn: QueryFunction<BaseItemDto[]>;
  hideIfEmpty?: boolean;
  scrollY?: number;
  enableLazyLoading?: boolean;
}

export const ScrollingCollectionList: React.FC<Props> = ({
  title,
  orientation = "vertical",
  disabled = false,
  queryFn,
  queryKey,
  hideIfEmpty = false,
  scrollY: _scrollY,
  enableLazyLoading: _enableLazyLoading,
  ...props
}) => {
  const { data, isLoading } = useQuery({
    queryKey: queryKey,
    queryFn,
    staleTime: 60 * 1000, // 1 minute
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
  });

  const { t } = useTranslation();
  const { settings } = useSettings();

  if (hideIfEmpty === true && data?.length === 0 && !isLoading) return null;
  if (disabled || !title) return null;

  return (
    <View {...props}>
      <CardRow
        enableActionSheet
        title={title}
        kind={orientation === "horizontal" ? "wide" : "portrait"}
        items={data ?? []}
        useEpisodePoster={settings?.useEpisodeImagesForNextUp}
        loading={isLoading}
        emptyText={t("home.no_items")}
      />
    </View>
  );
};
