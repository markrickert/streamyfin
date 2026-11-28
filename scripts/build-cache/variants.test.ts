import { artifactName, VARIANTS, variantById } from "./variants";

describe("variants", () => {
  it("defines all 10 variants with unique ids", () => {
    expect(VARIANTS).toHaveLength(10);
    const ids = new Set(VARIANTS.map((v) => v.id));
    expect(ids.size).toBe(10);
  });

  it("formats artifact names with recipe and fingerprint hash", () => {
    const sim = variantById("ios-phone-debug-simulator-unsigned");
    expect(sim).toBeDefined();
    expect(artifactName(sim!, "abc123")).toBe(
      "streamyfin-ios-phone-debug-simulator-unsigned-r1-fp-abc123",
    );

    const tv = variantById("android-tv-release-device-debugkey");
    expect(tv).toBeDefined();
    expect(artifactName(tv!, "def456")).toBe(
      "streamyfin-android-tv-release-device-debugkey-r1-fp-def456",
    );
  });

  it("assigns ipa, app, and apk kinds to the right variants", () => {
    const byKind = (kind: string) =>
      VARIANTS.filter((v) => v.kind === kind).length;
    expect(byKind("ipa")).toBe(3);
    expect(byKind("app")).toBe(3);
    expect(byKind("apk")).toBe(4);
  });

  it("separates repack (7d) and ensure (90d) retention policies", () => {
    for (const v of VARIANTS) {
      expect(v.retentionDays).toBe(v.mode === "repack" ? 7 : 90);
    }
  });

  it("keeps PR release APK ABIs trimmed while dev clients add x86_64", () => {
    expect(variantById("android-phone-release-device-debugkey")?.abis).toEqual([
      "arm64-v8a",
    ]);
    expect(variantById("android-tv-release-device-debugkey")?.abis).toEqual([
      "arm64-v8a",
      "armeabi-v7a",
    ]);
    expect(variantById("android-phone-debug-device-debugkey")?.abis).toEqual([
      "arm64-v8a",
      "x86_64",
    ]);
    expect(variantById("android-tv-debug-device-debugkey")?.abis).toEqual([
      "arm64-v8a",
      "armeabi-v7a",
      "x86_64",
    ]);
  });

  it("splits 6 repack and 4 ensure variants", () => {
    expect(VARIANTS.filter((v) => v.mode === "repack")).toHaveLength(6);
    expect(VARIANTS.filter((v) => v.mode === "ensure")).toHaveLength(4);
  });

  it("returns undefined for an unknown variant id", () => {
    expect(variantById("unknown-variant")).toBeUndefined();
  });
});
