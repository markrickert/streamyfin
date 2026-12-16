import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Animated, Pressable, View, type ViewInstance } from "react-native";
import { Text } from "@/components/common/Text";
import { useScaledTVTypography } from "@/constants/TVTypography";
import { scaleSize } from "@/utils/scaleSize";
import { useTVFocusAnimation } from "./hooks/useTVFocusAnimation";

export interface TVOptionCardProps {
  label: string;
  sublabel?: string;
  selected: boolean;
  compact?: boolean;
  hasTVPreferredFocus?: boolean;
  onPress: () => void;
  width?: number;
  height?: number;
}

export const TVOptionCard = React.forwardRef<ViewInstance, TVOptionCardProps>(
  (
    {
      label,
      sublabel,
      selected,
      compact = false,
      hasTVPreferredFocus = false,
      onPress,
      width = 160,
      height = 75,
    },
    ref,
  ) => {
    const typography = useScaledTVTypography();
    const showCheckmark = selected && !compact;
    const { focused, handleFocus, handleBlur, animatedStyle } =
      useTVFocusAnimation({ scaleAmount: 1.05 });

    return (
      <Pressable
        ref={ref}
        onPress={onPress}
        onFocus={handleFocus}
        onBlur={handleBlur}
        hasTVPreferredFocus={hasTVPreferredFocus}
      >
        <Animated.View
          style={[
            animatedStyle,
            {
              width,
              height,
              backgroundColor: focused
                ? "#fff"
                : selected
                  ? "rgba(255,255,255,0.15)"
                  : "rgba(255,255,255,0.08)",
              borderRadius: scaleSize(14),
              borderWidth: scaleSize(2),
              borderColor: focused
                ? "#fff"
                : selected
                  ? "rgba(255,255,255,0.6)"
                  : "transparent",
              justifyContent: "center",
              alignItems: "center",
              paddingHorizontal: scaleSize(12),
            },
          ]}
        >
          {/* Reserve the checkmark's space so focus cannot rewrap the label. */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              paddingLeft: showCheckmark ? scaleSize(10) : 0,
            }}
          >
            <Text
              style={{
                fontSize: typography.callout,
                color: focused ? "#000" : "#fff",
                fontWeight: selected ? "600" : "400",
                textAlign: "center",
                flexShrink: 1,
              }}
              numberOfLines={4}
            >
              {label}
            </Text>
            {showCheckmark && (
              <Ionicons
                name='checkmark'
                size={scaleSize(26)}
                color={focused ? "transparent" : "rgba(255,255,255,0.8)"}
                style={{ marginLeft: scaleSize(8), flexShrink: 0 }}
              />
            )}
          </View>
          {sublabel && (
            <Text
              style={{
                fontSize: typography.callout,
                color: focused ? "rgba(0,0,0,0.6)" : "rgba(255,255,255,0.5)",
                textAlign: "center",
                marginTop: scaleSize(2),
              }}
              numberOfLines={1}
            >
              {sublabel}
            </Text>
          )}
        </Animated.View>
      </Pressable>
    );
  },
);
