import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Animated, Pressable, View, type ViewInstance } from "react-native";
import { Text } from "@/components/common/Text";
import { getTVSheetCardLayout, TVSheetCard } from "@/constants/TVSheet";
import { useScaledTVTypography } from "@/constants/TVTypography";
import { scaleSize } from "@/utils/scaleSize";
import { useTVFocusAnimation } from "./hooks/useTVFocusAnimation";

export interface TVOptionCardProps {
  label: string;
  sublabel?: string;
  selected: boolean;
  hasTVPreferredFocus?: boolean;
  /** False keeps the focus off this card. */
  focusable?: boolean;
  onPress: () => void;
  onFocus?: () => void;
  width?: number;
  /** Minimum height in scaled layout units; text may require more room. */
  height?: number;
  labelLines?: number;
}

export const TVOptionCard = React.forwardRef<ViewInstance, TVOptionCardProps>(
  (
    {
      label,
      sublabel,
      selected,
      hasTVPreferredFocus = false,
      focusable,
      onPress,
      onFocus,
      width = scaleSize(TVSheetCard.width),
      height = scaleSize(TVSheetCard.minHeight),
      labelLines = TVSheetCard.labelLines,
    },
    ref,
  ) => {
    const typography = useScaledTVTypography();
    const layout = getTVSheetCardLayout(typography.callout, height, labelLines);
    const { focused, handleFocus, handleBlur, animatedStyle } =
      useTVFocusAnimation({ scaleAmount: 1.05, onFocus });

    return (
      <Pressable
        ref={ref}
        onPress={onPress}
        onFocus={handleFocus}
        onBlur={handleBlur}
        hasTVPreferredFocus={hasTVPreferredFocus}
        focusable={focusable}
      >
        <Animated.View
          style={[
            animatedStyle,
            {
              width,
              height: layout.height,
              backgroundColor: focused
                ? "#fff"
                : selected
                  ? "rgba(255,255,255,0.15)"
                  : "rgba(255,255,255,0.08)",
              borderRadius: scaleSize(14),
              borderWidth: layout.borderWidth,
              borderColor:
                selected && !focused ? "rgba(255,255,255,0.6)" : "transparent",
              justifyContent: "center",
              alignItems: "center",
              paddingHorizontal: layout.padding,
              paddingVertical: layout.padding,
            },
          ]}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              width: "100%",
            }}
          >
            <Text
              style={{
                fontSize: typography.callout,
                lineHeight: layout.lineHeight,
                color: focused ? "#000" : "#fff",
                fontWeight: focused || selected ? "600" : "400",
                textAlign: "center",
                flexShrink: 1,
              }}
              numberOfLines={labelLines}
              ellipsizeMode='tail'
            >
              {label}
            </Text>
            {selected && (
              <Ionicons
                name='checkmark'
                size={scaleSize(TVSheetCard.checkmarkSize)}
                color='rgba(255,255,255,0.8)'
                style={{
                  marginLeft: scaleSize(TVSheetCard.checkmarkGap),
                  flexShrink: 0,
                  opacity: focused ? 0 : 1,
                }}
              />
            )}
          </View>
          {sublabel && (
            <Text
              style={{
                fontSize: typography.callout,
                lineHeight: layout.lineHeight,
                color: focused ? "rgba(0,0,0,0.6)" : "rgba(255,255,255,0.5)",
                textAlign: "center",
                marginTop: layout.subtitleGap,
              }}
              numberOfLines={1}
              ellipsizeMode='tail'
            >
              {sublabel}
            </Text>
          )}
        </Animated.View>
      </Pressable>
    );
  },
);
