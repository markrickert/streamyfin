# A Persisted Polling Query Can Rewrite the Whole Cache on Every Tick

**Date**: 2026-11-02
**Category**: state-and-data
**Key files**: `utils/log.tsx`, `utils/queryPersistence.ts`, `hooks/useFocusedRefetchInterval.ts`, `node_modules/@tanstack/query-persist-client-core/src/persist.ts`

## Detail

Each fetch emits `updated` cache events. For each event, `persistQueryClientSubscribe` (`persist.ts`) dehydrates the whole persisted cache. A successful refetch of a persisted query advances its update count even when the data is identical, so `withoutRedundantSaves` (`utils/queryPersistence.ts`) forwards the save. The five-second throttle in `app/_layout.tsx` coalesces startup saves into one MMKV write per window. A 60-second poll still triggers a full serialization and write on each successful tick.

`LogProvider` did this for every user. It sits in `app/_layout.tsx` for the whole session and polled `["logs"]` once a second, so the cache was written about once a second whether or not anyone was looking at the logs. The query was also persisted itself, because `queryDehydrateOptions` persisted anything with `gcTime !== 0` at the time. It now persists only the families in `PERSISTED_QUERY_FAMILIES` (`constants/QueryPersistence.ts`) and still excludes `gcTime: 0`.

The Sessions badge's five-second poll of `["sessions"]` still emits cache events. That query is outside the allowlist, so `withoutRedundantSaves` skips the write when the persisted queries are unchanged. Keep `gcTime: 0` on non-persisted pollers so they stay off disk even if their family joins the allowlist.

Use `useFocusedRefetchInterval` inside an Expo Router screen or its descendants. It pauses polling when the route loses focus or `nativePlayerActiveAtom` is true. The fully native player overlays the route without changing focus. `components/home/Home.tv.test.tsx` verifies pause and resume on route focus changes. `components/series/TVSeriesPage.test.tsx` verifies both focus changes and native player presentation and dismissal.

`useLog()` registers a watcher through `useFocusEffect`. `LogProvider` polls `["logs"]` only while at least one watcher is active. The Jest router mock runs that effect on mount and cleans it up on unmount. `utils/useLog.test.tsx` verifies that polling follows consumer mounts and unmounts and that the query stays out of the persisted cache.
