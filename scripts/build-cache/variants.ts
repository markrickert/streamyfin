import { expo } from "../../app.json";

export type Os = "ios" | "android";
export type Form = "phone" | "tv";
export type BuildConfig = "debug";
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
    const target = os === "ios" ? "simulator-unsigned" : "device-debugkey";
    VARIANTS.push({
      id: `${os}-${form}-debug-${target}`,
      os,
      form,
      config: "debug",
      recipe: "r1",
      kind: os === "ios" ? "app" : "apk",
    });
  }
}

export const artifactName = (variant: Variant, hash: string) =>
  `streamyfin-cache-${variant.id}-${variant.recipe}-fp-${hash}`;

export const variantById = (id: string) =>
  VARIANTS.find((variant) => variant.id === id);
