import {
  artifactName,
  configuredAbis,
  VARIANTS,
  variantById,
} from "./variants";

it("resolves four distinct Debug targets and no Release ones", () => {
  const names = VARIANTS.map((v) => artifactName(v, "abc"));
  expect(new Set(names).size).toBe(4);
  expect(names).toContain(
    "streamyfin-cache-ios-tv-debug-simulator-unsigned-r1-fp-abc",
  );
  expect(names).toContain(
    "streamyfin-cache-android-phone-debug-device-debugkey-r1-fp-abc",
  );
  expect(variantById("ios-phone-release-simulator-unsigned")).toBeUndefined();
  expect(variantById("android-phone-release-device-debugkey")).toBeUndefined();
  expect(configuredAbis).toEqual(
    expect.arrayContaining(["arm64-v8a", "armeabi-v7a", "x86_64"]),
  );
});
