import { Ionicons } from "@expo/vector-icons";
import type React from "react";
import { useTranslation } from "react-i18next";
import { Animated, Pressable, View } from "react-native";
import { Text } from "@/components/common/Text";
import { useTVFocusAnimation } from "@/components/tv/hooks/useTVFocusAnimation";
import { useScaledTVTypography } from "@/constants/TVTypography";
import { scaleSize } from "@/utils/scaleSize";
import type { SavedServerAccount } from "@/utils/secureCredentials";

interface TVAccountCardProps {
  account: SavedServerAccount;
  onPress: () => void;
  onLongPress?: () => void;
  hasTVPreferredFocus?: boolean;
}

export const TVAccountCard: React.FC<TVAccountCardProps> = ({
  account,
  onPress,
  onLongPress,
  hasTVPreferredFocus,
}) => {
  const typography = useScaledTVTypography();
  const { t } = useTranslation();
  const {
    focused: isFocused,
    handleFocus,
    handleBlur,
    animatedStyle,
  } = useTVFocusAnimation({ scaleAmount: 1.03 });

  const getSecurityIcon = (): keyof typeof Ionicons.glyphMap => {
    switch (account.securityType) {
      case "pin":
        return "keypad";
      case "password":
        return "lock-closed";
      default:
        return "key";
    }
  };

  const getSecurityText = (): string => {
    switch (account.securityType) {
      case "pin":
        return t("save_account.pin_code");
      case "password":
        return t("save_account.password");
      default:
        return t("save_account.no_protection");
    }
  };

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      onFocus={handleFocus}
      onBlur={handleBlur}
      hasTVPreferredFocus={hasTVPreferredFocus}
    >
      <Animated.View style={animatedStyle}>
        <View
          style={{
            backgroundColor: isFocused ? "#2a2a2a" : "#262626",
            borderWidth: 2,
            borderColor: isFocused ? "#FFFFFF" : "transparent",
            borderRadius: scaleSize(16),
            paddingHorizontal: scaleSize(24),
            paddingVertical: scaleSize(20),
            flexDirection: "row",
            alignItems: "center",
          }}
        >
          {/* Avatar */}
          <View
            style={{
              width: scaleSize(56),
              height: scaleSize(56),
              backgroundColor: "#404040",
              borderRadius: scaleSize(28),
              alignItems: "center",
              justifyContent: "center",
              marginRight: scaleSize(20),
            }}
          >
            <Ionicons name='person' size={scaleSize(28)} color='white' />
          </View>

          {/* Account Info */}
          <View style={{ flex: 1 }}>
            <Text
              style={{
                fontSize: typography.heading,
                fontWeight: "600",
                color: "#FFFFFF",
              }}
            >
              {account.username}
            </Text>
            <Text
              style={{
                fontSize: typography.callout,
                color: "#9CA3AF",
                marginTop: scaleSize(4),
              }}
            >
              {getSecurityText()}
            </Text>
          </View>

          {/* Security Icon */}
          <Ionicons
            name={getSecurityIcon()}
            size={scaleSize(24)}
            color='#fff'
          />
        </View>
      </Animated.View>
    </Pressable>
  );
};
