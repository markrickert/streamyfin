import { expo } from "../../app.json";

export type Os = "ios" | "android";
export type Form = "phone" | "tv";
export type BuildConfig = "debug" | "release";
export type BinaryKind = "app" | "apk";

const buildProperties = expo.plugins.find(
  (p) => Array.isArray(p) && p[0] === "expo-build-properties",
) as [string, { android: { buildArchs: string[] } }];
export const configuredAbis = buildProperties[1].android.buildArchs;

export interface Variant {
  id: string;
  os: Os;
  form: Form;
  config: BuildConfig;
  recipe: string;
  kind: BinaryKind;
}

export const VARIANTS: Variant[] = [];
for (const os of ["ios", "android"] as const) {
  for (const form of ["phone", "tv"] as const) {
    for (const config of ["debug", "release"] as const) {
      const target = os === "ios" ? "simulator-unsigned" : "device-debugkey";
      VARIANTS.push({
        id: `${os}-${form}-${config}-${target}`,
        os,
        form,
        config,
        recipe: "r1",
        kind: os === "ios" ? "app" : "apk",
      });
    }
  }
}

export const artifactName = (variant: Variant, hash: string) =>
  variant.os === "android" && variant.config === "release"
    ? `streamyfin-android-${variant.form}-apk-fp-${hash}`
    : `streamyfin-cache-${variant.id}-${variant.recipe}-fp-${hash}`;

export const variantById = (id: string) =>
  VARIANTS.find((variant) => variant.id === id);
