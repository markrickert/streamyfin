import React, { useRef, useState } from "react";
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  View,
  type ViewInstance,
} from "react-native";
import { scaleSize } from "@/utils/scaleSize";

export interface TVFocusablePosterProps {
  children: React.ReactNode;
  onPress: () => void;
  onLongPress?: () => void;
  hasTVPreferredFocus?: boolean;
  borderRadius: number;
  /** Opaque artwork backing. Omit for translucent cards to use a focus ring. */
  artworkColor?: string;
  scaleAmount?: number;
  onFocus?: () => void;
  onBlur?: () => void;
  disabled?: boolean;
  /** When true, the item remains focusable even when disabled (for navigation purposes) */
  focusableWhenDisabled?: boolean;
  /** Setter function for the ref (for focus guide destinations) */
  refSetter?: (ref: ViewInstance | null) => void;
}

export const TVFocusablePoster: React.FC<TVFocusablePosterProps> = ({
  children,
  onPress,
  onLongPress,
  hasTVPreferredFocus = false,
  borderRadius,
  artworkColor,
  scaleAmount = 1.05,
  onFocus: onFocusProp,
  onBlur: onBlurProp,
  disabled = false,
  focusableWhenDisabled = false,
  refSetter,
}) => {
  const [focused, setFocused] = useState(false);
  const scale = useRef(new Animated.Value(1)).current;

  const animateTo = (value: number) =>
    Animated.timing(scale, {
      toValue: value,
      duration: 150,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();

  return (
    <Pressable
      ref={refSetter}
      onPress={onPress}
      onLongPress={onLongPress}
      onFocus={() => {
        setFocused(true);
        animateTo(scaleAmount);
        onFocusProp?.();
      }}
      onBlur={() => {
        setFocused(false);
        animateTo(1);
        onBlurProp?.();
      }}
      hasTVPreferredFocus={hasTVPreferredFocus && !disabled}
      disabled={disabled}
      focusable={!disabled || focusableWhenDisabled}
    >
      <Animated.View
        style={{
          transform: [{ scale }],
          borderRadius,
          backgroundColor: artworkColor,
          shadowColor: "#fff",
          shadowOffset: { width: 0, height: 0 },
          shadowOpacity: artworkColor && focused ? 0.3 : 0,
          shadowRadius: 12,
        }}
      >
        {children}
        {!artworkColor && (
          <View
            pointerEvents='none'
            style={{
              ...StyleSheet.absoluteFill,
              borderRadius,
              borderWidth: scaleSize(2),
              borderColor: focused ? "#fff" : "transparent",
            }}
          />
        )}
      </Animated.View>
    </Pressable>
  );
};
