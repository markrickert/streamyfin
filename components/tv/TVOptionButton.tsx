import React from "react";
import { Animated, Pressable, View, type ViewInstance } from "react-native";
import { Text } from "@/components/common/Text";
import { TVSurfaceStyles } from "@/components/tv/tvSurfaceStyles";
import { useScaledTVTypography } from "@/constants/TVTypography";
import { scaleSize } from "@/utils/scaleSize";
import { useTVFocusAnimation } from "./hooks/useTVFocusAnimation";

export interface TVOptionButtonProps {
  label: string;
  value: string;
  onPress: () => void;
  hasTVPreferredFocus?: boolean;
  maxWidth?: number;
}

export const TVOptionButton = React.forwardRef<
  ViewInstance,
  TVOptionButtonProps
>(({ label, value, onPress, hasTVPreferredFocus, maxWidth }, ref) => {
  const typography = useScaledTVTypography();
  const { focused, handleFocus, handleBlur, animatedStyle } =
    useTVFocusAnimation({ scaleAmount: 1.02, duration: 120 });

  return (
    <Pressable
      ref={ref}
      onPress={onPress}
      onFocus={handleFocus}
      onBlur={handleBlur}
      hasTVPreferredFocus={hasTVPreferredFocus}
    >
      <Animated.View style={[animatedStyle]}>
        <View
          style={[
            TVSurfaceStyles.glass,
            {
              borderRadius: scaleSize(8),
              paddingVertical: scaleSize(10),
              paddingHorizontal: scaleSize(16),
              flexDirection: "row",
              alignItems: "center",
              gap: scaleSize(8),
              maxWidth,
            },
            focused && { backgroundColor: "#fff", borderColor: "#fff" },
          ]}
        >
          <Text
            style={{
              fontSize: typography.callout,
              color: focused ? "#444" : "#bbb",
              flexShrink: 0,
            }}
          >
            {label}
          </Text>
          <Text
            style={{
              fontSize: typography.callout,
              color: focused ? "#000" : "#E5E7EB",
              fontWeight: "500",
              flexShrink: 1,
            }}
            numberOfLines={1}
          >
            {value}
          </Text>
        </View>
      </Animated.View>
    </Pressable>
  );
});
