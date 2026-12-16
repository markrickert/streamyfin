import type React from "react";
import { Animated, Pressable, View } from "react-native";
import { Text } from "@/components/common/Text";
import { useTVFocusAnimation } from "@/components/tv/hooks/useTVFocusAnimation";
import { useScaledTVTypography } from "@/constants/TVTypography";
import { scaleSize } from "@/utils/scaleSize";

interface TVSaveAccountToggleProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  label: string;
  hasTVPreferredFocus?: boolean;
  disabled?: boolean;
}

export const TVSaveAccountToggle: React.FC<TVSaveAccountToggleProps> = ({
  value,
  onValueChange,
  label,
  hasTVPreferredFocus,
  disabled = false,
}) => {
  const typography = useScaledTVTypography();
  const {
    focused: isFocused,
    handleFocus,
    handleBlur,
    animatedStyle,
  } = useTVFocusAnimation({ scaleAmount: 1.02 });

  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      onFocus={handleFocus}
      onBlur={handleBlur}
      hasTVPreferredFocus={hasTVPreferredFocus && !disabled}
      disabled={disabled}
      focusable={!disabled}
    >
      <Animated.View style={animatedStyle}>
        <View
          style={{
            backgroundColor: isFocused ? "#2a2a2a" : "#1a1a1a",
            borderWidth: 2,
            borderColor: isFocused ? "#FFFFFF" : "transparent",
            borderRadius: scaleSize(16),
            paddingHorizontal: scaleSize(24),
            paddingVertical: scaleSize(20),
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Text
            style={{
              fontSize: typography.callout,
              color: "#FFFFFF",
            }}
          >
            {label}
          </Text>
          <View
            pointerEvents='none'
            style={{
              width: scaleSize(60),
              height: scaleSize(34),
              borderRadius: scaleSize(17),
              backgroundColor: value ? "#fff" : "#3f3f46",
              justifyContent: "center",
              paddingHorizontal: scaleSize(3),
            }}
          >
            <View
              style={{
                width: scaleSize(28),
                height: scaleSize(28),
                borderRadius: scaleSize(14),
                backgroundColor: value ? "#000" : "#fff",
                alignSelf: value ? "flex-end" : "flex-start",
              }}
            />
          </View>
        </View>
      </Animated.View>
    </Pressable>
  );
};
