import { useIsFocused } from "expo-router";
import { useRef } from "react";

/**
 * Whether this screen has been focused at least once. It stays true after the
 * screen loses focus, so a screen that gates its content on it keeps its state.
 *
 * The native tab bars mount every tab at launch. A heavy tab root then renders
 * during the first screen's load and again on every provider update, for a
 * page nobody has opened.
 */
export const useHasBeenFocused = () => {
  const focused = useIsFocused();
  const hasBeenFocused = useRef(false);
  if (focused) hasBeenFocused.current = true;
  return hasBeenFocused.current;
};
