import { type ReactNode, useEffect, useState } from "react";
import { View } from "react-native";
import { FreezeWhenBlurred } from "@/components/common/FreezeWhenBlurred";
import { Loader } from "@/components/Loader";
import { useHasBeenFocused } from "@/hooks/useHasBeenFocused";

/** The longest the spinner waits for `prepare` before the page mounts anyway. */
const PREPARE_TIMEOUT_MS = 2000;

const nextFrames = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

/**
 * A tab page that is heavy to mount. The native tab bars mount every tab at
 * launch, so this renders nothing for a tab nobody has opened. On the first
 * visit it draws a spinner, waits for `prepare` (the data the page reads, so
 * it mounts once instead of rendering again in full as each answer arrives)
 * and for two frames so the spinner is on screen, then mounts the page: the
 * mount blocks the JS thread for its whole length and a page mounted in the
 * same pass would show a frozen tab bar instead.
 *
 * Once mounted the page stays, so it keeps its state, and it does not
 * re-render while its tab is not showing.
 */
export const DeferredTabContent = ({
  children,
  prepare,
}: {
  children: ReactNode;
  /** Resolves when the data the page reads is available. Must not reject. */
  prepare?: () => Promise<unknown>;
}) => {
  const hasBeenFocused = useHasBeenFocused();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (!hasBeenFocused) return;
    let cancelled = false;
    const ready = Promise.race([
      prepare?.() ?? Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, PREPARE_TIMEOUT_MS)),
    ]);
    Promise.all([ready, nextFrames()]).then(() => {
      if (!cancelled) setMounted(true);
    });
    return () => {
      cancelled = true;
    };
  }, [hasBeenFocused]);

  if (mounted) return <FreezeWhenBlurred>{children}</FreezeWhenBlurred>;
  if (!hasBeenFocused) return null;
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: "#000000",
        justifyContent: "center",
        alignItems: "center",
      }}
    >
      <Loader />
    </View>
  );
};
