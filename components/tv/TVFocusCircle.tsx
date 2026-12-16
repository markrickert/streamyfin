import type { ReactNode } from "react";
import { Platform, View } from "react-native";

interface TVFocusCircleProps {
  children: ReactNode;
  size: number;
  focused: boolean;
  glowOpacity: number;
  glowRadius: number;
  marginBottom?: number;
}

/** Keep the shadow outside the clipped photo and the label outside the shadow. */
export function TVFocusCircle({
  children,
  size,
  focused,
  glowOpacity,
  glowRadius,
  marginBottom,
}: TVFocusCircleProps) {
  const glowing = Platform.OS === "ios" && focused;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        marginBottom,
        backgroundColor: glowing ? "#1a1a1a" : "transparent",
        shadowColor: "#fff",
        shadowOffset: { width: 0, height: 0 },
        shadowOpacity: glowing ? glowOpacity : 0,
        shadowRadius: glowRadius,
      }}
    >
      {children}
    </View>
  );
}
