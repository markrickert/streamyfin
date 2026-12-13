import React, { useState } from "react";
import { View, type ViewInstance } from "react-native";
import { Text } from "@/components/common/Text";
import { TVAutoQualitySettings } from "@/components/settings/TVAutoQualitySettings";
import { useScaledTVTypography } from "@/constants/TVTypography";
import type { Settings } from "@/utils/atoms/settings";
import { scaleSize } from "@/utils/scaleSize";
import { TVCustomHeadersSection } from "./TVCustomHeadersSection";
import { TVLogoutButton } from "./TVLogoutButton";
import { TVSectionHeader } from "./TVSectionHeader";
import { TVSettingsOptionButton } from "./TVSettingsOptionButton";
import { TVSettingsRow } from "./TVSettingsRow";
import { TVSettingsStepper } from "./TVSettingsStepper";
import { TVSettingsTextInput } from "./TVSettingsTextInput";
import { TVSettingsToggle } from "./TVSettingsToggle";

/**
 * The data model of the TV settings tab: one flat list of descriptors, each
 * holding only primitives so a memoized row can tell "nothing about me
 * changed" by comparing fields. What a row does on press is not in the
 * descriptor — the screen keeps that in TVSettingsHandlers, whose functions
 * stay referentially stable across renders, and option payloads are built
 * when the row is pressed instead of on every render.
 */
interface TVSettingsItemBase {
  id: string;
}

interface Disableable {
  disabled?: boolean;
  /** Locked by the Streamyfin plugin; the row dims and says why. */
  disabledByAdmin?: boolean;
}

/** The page's own heading. */
export interface TVSettingsTitleItem extends TVSettingsItemBase {
  kind: "title";
  title: string;
}

/** A section heading between groups of rows. */
export interface TVSettingsHeaderItem extends TVSettingsItemBase {
  kind: "header";
  title: string;
}

/** A boolean switch row. */
export interface TVSettingsToggleItem extends TVSettingsItemBase, Disableable {
  kind: "toggle";
  label: string;
  /** The key written on toggle, through updateMediaSettings when `media`. */
  setting: keyof Settings;
  media?: boolean;
  value: boolean;
}

/** A row that opens the option modal, or fires an action like Clear cache. */
export interface TVSettingsOptionItem extends TVSettingsItemBase, Disableable {
  kind: "option";
  label: string;
  value: string;
  /** The key the modal's onSelect writes; absent for action rows. */
  setting?: keyof Settings;
}

/** A minus/value/plus row over a numeric setting. */
export interface TVSettingsStepperItem extends TVSettingsItemBase, Disableable {
  kind: "stepper";
  label: string;
  setting: keyof Settings;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Decimal places to round to; subtitle size steps in tenths. */
  precision?: number;
  format?: "multiplier" | "percent" | "seconds" | "megabytes";
}

/** A read-only label/value row, like the user and server lines. */
export interface TVSettingsInfoItem extends TVSettingsItemBase {
  kind: "info";
  label: string;
  value: string;
}

/** Small gray text under a row: limitation note, hint, or footer. */
export interface TVSettingsNoteItem extends TVSettingsItemBase {
  kind: "note";
  text: string;
  variant: "note" | "hint" | "foot";
}

/** The OpenSubtitles API key input; keeps its own text state until blur. */
export interface TVSettingsApiKeyItem extends TVSettingsItemBase {
  kind: "apiKey";
  label: string;
  placeholder: string;
  value: string;
  /** The key committed on blur. */
  setting?: keyof Settings;
}

/** The Auto quality rows, which own their hooks and modal picks. */
export interface TVSettingsAutoQualityItem extends TVSettingsItemBase {
  kind: "autoQuality";
}

/** The per-integration proxy auth header editors. */
export interface TVSettingsCustomHeadersItem extends TVSettingsItemBase {
  kind: "customHeaders";
  serverUrl: string | undefined;
}

/** The logout button at the foot of the page. */
export interface TVSettingsLogoutItem extends TVSettingsItemBase {
  kind: "logout";
}

export type TVSettingsItem =
  | TVSettingsTitleItem
  | TVSettingsHeaderItem
  | TVSettingsToggleItem
  | TVSettingsOptionItem
  | TVSettingsStepperItem
  | TVSettingsInfoItem
  | TVSettingsNoteItem
  | TVSettingsApiKeyItem
  | TVSettingsAutoQualityItem
  | TVSettingsCustomHeadersItem
  | TVSettingsLogoutItem;

/** What the row components call back into; every entry is stable per screen. */
export interface TVSettingsHandlers {
  /** Option and action rows: the screen looks the press handler up by id. */
  onPress: (id: string) => void;
  onToggle: (
    setting: keyof Settings,
    media: boolean | undefined,
    value: boolean,
  ) => void;
  onStep: (item: TVSettingsStepperItem, delta: 1 | -1) => void;
  onCommitApiKey: (text: string) => void;
}

const formatStepperValue = (
  format: TVSettingsStepperItem["format"],
  value: number,
): string => {
  switch (format) {
    case "multiplier":
      return `${value.toFixed(1)}x`;
    case "percent":
      return `${value}%`;
    case "seconds":
      return `${value}s`;
    case "megabytes":
      return `${value} MB`;
    default:
      return String(value);
  }
};

const noteStyles = (
  variant: "note" | "hint" | "foot",
  typography: ReturnType<typeof useScaledTVTypography>,
) => {
  switch (variant) {
    case "hint":
      return {
        color: "#9CA3AF",
        fontSize: typography.callout - 2,
        marginBottom: 16,
        marginLeft: 8,
      };
    case "foot":
      return {
        color: "#6B7280",
        fontSize: typography.callout - 4,
        marginTop: 8,
        marginLeft: 8,
      };
    default:
      return {
        color: "#9CA3AF",
        fontSize: typography.callout - 2,
        marginTop: scaleSize(4),
        marginBottom: scaleSize(12),
        marginLeft: scaleSize(8),
        marginRight: scaleSize(8),
      };
  }
};

/**
 * The OpenSubtitles key input, a row of its own because it holds local state:
 * the key is typed locally and committed to the settings on blur, matching
 * what the screen used to do in `openSubtitlesApiKey`.
 */
const ApiKeyRow: React.FC<{
  item: TVSettingsApiKeyItem;
  handlers: TVSettingsHandlers;
  disabled?: boolean;
}> = ({ item, handlers, disabled }) => {
  const [value, setValue] = useState(item.value);
  return (
    <TVSettingsTextInput
      label={item.label}
      value={value}
      placeholder={item.placeholder}
      onChangeText={setValue}
      onBlur={() => handlers.onCommitApiKey(value)}
      disabled={disabled}
      secureTextEntry
    />
  );
};

interface ItemProps {
  item: TVSettingsItem;
  handlers: TVSettingsHandlers;
  /** Disables every focusable row the view renders; the page sets it while a modal overlay is up. */
  disabled?: boolean;
}

const TVSettingsListItemView = React.forwardRef<ViewInstance, ItemProps>(
  ({ item, handlers, disabled }, ref) => {
    const typography = useScaledTVTypography();

    switch (item.kind) {
      case "title":
        return (
          <Text
            style={{
              fontSize: typography.title,
              fontWeight: "bold",
              color: "#FFFFFF",
              marginBottom: 8,
            }}
          >
            {item.title}
          </Text>
        );
      case "header":
        return <TVSectionHeader title={item.title} />;
      case "toggle":
        return (
          <TVSettingsToggle
            label={item.label}
            value={item.value}
            disabled={disabled || item.disabled}
            disabledByAdmin={item.disabledByAdmin}
            onToggle={(value) =>
              handlers.onToggle(item.setting, item.media, value)
            }
          />
        );
      case "option":
        return (
          <TVSettingsOptionButton
            ref={ref}
            label={item.label}
            value={item.value}
            disabled={disabled || item.disabled}
            disabledByAdmin={item.disabledByAdmin}
            onPress={() => handlers.onPress(item.id)}
          />
        );
      case "stepper":
        return (
          <TVSettingsStepper
            label={item.label}
            value={item.value}
            disabled={disabled || item.disabled}
            disabledByAdmin={item.disabledByAdmin}
            onDecrease={() => handlers.onStep(item, -1)}
            onIncrease={() => handlers.onStep(item, 1)}
            formatValue={(v) => formatStepperValue(item.format, v)}
          />
        );
      case "info":
        return (
          <TVSettingsRow
            label={item.label}
            value={item.value}
            showChevron={false}
          />
        );
      case "note":
        return (
          <Text style={noteStyles(item.variant, typography)}>{item.text}</Text>
        );
      case "apiKey":
        return (
          <ApiKeyRow item={item} handlers={handlers} disabled={disabled} />
        );
      case "autoQuality":
        return <TVAutoQualitySettings disabled={disabled} />;
      case "customHeaders":
        return (
          <TVCustomHeadersSection
            serverUrl={item.serverUrl}
            disabled={disabled}
          />
        );
      case "logout":
        return (
          <View style={{ marginTop: 48, alignItems: "center" }}>
            <TVLogoutButton
              disabled={disabled}
              onPress={() => handlers.onPress(item.id)}
            />
          </View>
        );
    }
  },
);

const itemEqual = (a: TVSettingsItem, b: TVSettingsItem): boolean => {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  const av = a as unknown as Record<string, unknown>;
  const bv = b as unknown as Record<string, unknown>;
  const aKeys = Object.keys(av);
  if (aKeys.length !== Object.keys(bv).length) return false;
  for (const key of aKeys) {
    if (av[key] !== bv[key]) return false;
  }
  return true;
};

/**
 * A settings row that skips rendering while its descriptor's fields all hold
 * the same values — which is most rows on most writes, since a settings write
 * rebuilds the descriptor array but only changes the rows it touched.
 */
export const TVSettingsListItem = React.memo(
  TVSettingsListItemView,
  (prev, next) =>
    prev.disabled === next.disabled &&
    prev.handlers === next.handlers &&
    itemEqual(prev.item, next.item),
);
