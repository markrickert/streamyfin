import type { Query } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useAtomValue } from "jotai";
import { nativePlayerActiveAtom } from "@/utils/atoms/nativePlayer";

type RefetchInterval =
  | number
  | false
  | ((query: Query<any, any, any, any>) => number | false | undefined)
  | undefined;

/**
 * React Query keeps an interval alive while its observer is mounted, even when
 * the route is hidden behind another tab or the fully native player. Polling
 * then answers nothing anyone can see, and a persisted query rewrites the
 * whole MMKV cache on every tick.
 */
export const useFocusedRefetchInterval = (
  refetchInterval: RefetchInterval,
): RefetchInterval => {
  const isFocused = useIsFocused();
  const nativePlayerActive = useAtomValue(nativePlayerActiveAtom);
  return isFocused && !nativePlayerActive ? refetchInterval : undefined;
};
