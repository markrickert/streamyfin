import { useSegments } from "expo-router";
import type React from "react";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { ViewProps } from "react-native";
import type { CardData } from "@/components/cards/CardData";
import { CardRow } from "@/components/cards/CardRow";
import useRouter from "@/hooks/useAppRouter";
import { useSeerr } from "@/hooks/useSeerr";
import type { MovieDetails, TvDetails } from "@/utils/seerr/types";

const CastSlide: React.FC<
  { details?: MovieDetails | TvDetails } & ViewProps
> = ({ details, ...props }) => {
  const { t } = useTranslation();
  const { seerrApi } = useSeerr();
  const router = useRouter();
  const segments = useSegments();
  const from = (segments as string[])[2] || "(home)";

  const cards = useMemo<CardData[]>(() => {
    if (!details?.credits?.cast?.length) return [];
    return details.credits.cast.map((item) => ({
      id: item.id.toString(),
      title: item.name,
      subtitle: item.character,
      imageUrl:
        seerrApi?.imageProxy(item.profilePath, "w600_and_h900_bestv2") ??
        undefined,
    }));
  }, [details?.credits?.cast, seerrApi]);

  const handlePressId = useCallback(
    (id: string) => {
      if (from === "(home)" || from === "(search)" || from === "(libraries)") {
        router.push(`/(auth)/(tabs)/${from}/seerr/person/${id}`);
      }
    },
    [from, router],
  );

  if (!cards.length) return null;

  return (
    <CardRow
      title={t("seerr.cast")}
      cards={cards}
      kind='portrait'
      textPlacement='below'
      onPressId={handlePressId}
      hideIfEmpty
      {...props}
    />
  );
};

export default CastSlide;
