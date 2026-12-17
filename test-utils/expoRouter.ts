import { createContext, useEffect, useSyncExternalStore } from "react";

/**
 * What the screens under test navigate with. `useAppRouter` wraps this one, so
 * a scenario can assert where a press would have gone:
 * `expect(router.push).toHaveBeenCalledWith(...)`.
 */
export const router = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  navigate: jest.fn(),
  setParams: jest.fn(),
  dismiss: jest.fn(),
  canGoBack: () => false,
};

// Stable across renders, as the real navigator object is: a hook that puts
// `useNavigation()` in a callback's deps would loop on a fresh one each time.
const navigation = {
  setOptions: () => {},
  addListener: () => () => {},
  getState: () => ({ routes: [] }),
  reset: () => {},
};

let screenFocused = true;
const focusListeners = new Set<() => void>();

/** Moves the route the double represents out of focus and back. */
export const setExpoRouterFocused = (focused: boolean) => {
  if (screenFocused === focused) return;
  screenFocused = focused;
  for (const listener of [...focusListeners]) listener();
};

const subscribeToFocus = (listener: () => void) => {
  focusListeners.add(listener);
  return () => {
    focusListeners.delete(listener);
  };
};

const getFocus = () => screenFocused;
const useIsFocused = () =>
  useSyncExternalStore(subscribeToFocus, getFocus, getFocus);

/**
 * An `expo-router` module double for perf scenarios: a screen rendered on its
 * own, with no navigator above it. A spec that needs route params spreads it
 * and overrides `useLocalSearchParams`.
 */
export const expoRouterModule = {
  useRouter: () => router,
  useSegments: () => ["(auth)", "(tabs)"],
  useNavigation: () => navigation,
  useLocalSearchParams: () => ({}),
  useGlobalSearchParams: () => ({}),
  useIsFocused,
  useFocusEffect: (callback: () => undefined | (() => void)) => {
    useEffect(() => callback?.(), [callback]);
  },
};

/** `expo-router/react-navigation`, with no navigator, so no navigation context. */
export const reactNavigationModule = {
  NavigationContext: createContext(undefined),
  useHeaderHeight: () => 64,
};
