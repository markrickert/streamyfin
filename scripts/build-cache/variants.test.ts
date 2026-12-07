import {
  artifactName,
  configuredAbis,
  VARIANTS,
  variantById,
} from "./variants";

it("resolves eight distinct local targets and shares the existing Android Release bases", () => {
  const names = VARIANTS.map((v) => artifactName(v, "abc"));
  expect(new Set(names).size).toBe(8);
  expect(
    names.filter((name) => name.startsWith("streamyfin-cache-")),
  ).toHaveLength(6);
  expect(names).toContain(
    "streamyfin-cache-ios-tv-release-simulator-unsigned-r1-fp-abc",
  );
  expect(names).toContain("streamyfin-android-tv-apk-fp-abc");
  expect(names).toContain("streamyfin-android-phone-apk-fp-abc");
  expect(variantById("ios-phone-release-device-signed")).toBeUndefined();
  expect(configuredAbis).toEqual(
    expect.arrayContaining(["arm64-v8a", "armeabi-v7a", "x86_64"]),
  );
});
