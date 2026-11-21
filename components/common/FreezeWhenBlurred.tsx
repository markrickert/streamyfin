import { useIsFocused } from "expo-router";
import { Fragment, type ReactNode, Suspense } from "react";

const Suspender = ({
  frozen,
  children,
}: {
  frozen: boolean;
  children: ReactNode;
}) => {
  // A promise that never settles keeps the boundary suspended. A new one for
  // each render: React attaches a listener to what it catches.
  if (frozen) throw new Promise<never>(() => {});
  return <Fragment>{children}</Fragment>;
};

/**
 * Keeps a tab's content from re-rendering while the tab is not on screen.
 *
 * The native tab bars keep every tab mounted, and a navigation update (a tab
 * switch changes the segments, the safe area and the scenes) re-rendered the
 * whole of Home on each one: 1.1 to 1.4 s on an Apple TV HD, for a page that
 * was not showing. A suspended subtree skips every update, whichever context
 * or hook asks for it, and renders once, with the latest state, when the tab
 * is focused again. Its native views stay, hidden, so nothing remounts.
 *
 * This is the technique `react-freeze` packages for `react-native-screens`'
 * `freezeOnBlur`, which native tabs do not use.
 */
export const FreezeWhenBlurred = ({ children }: { children: ReactNode }) => {
  const focused = useIsFocused();
  return (
    <Suspense fallback={null}>
      <Suspender frozen={!focused}>{children}</Suspender>
    </Suspense>
  );
};
