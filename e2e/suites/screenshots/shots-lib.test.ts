import {
  findRepackSource,
  hashFiles,
  isPlatform,
  noiseKey,
  parseBootedIphone,
  pickEmulator,
  shortSha,
} from "./shots-lib";

describe("findRepackSource", () => {
  const cached = [
    { sha: "aaaaaaaa11", fingerprint: "f1" },
    { sha: "bbbbbbbb22", fingerprint: "f2" },
  ];

  it("returns a build with the same native fingerprint", () => {
    expect(findRepackSource(cached, "f2", "cccccccc33")?.sha).toBe(
      "bbbbbbbb22",
    );
  });

  it("never returns the commit being built", () => {
    expect(findRepackSource(cached, "f2", "bbbbbbbb22")).toBeUndefined();
  });

  it("returns nothing when the native code differs from every cached build", () => {
    expect(findRepackSource(cached, "f9", "cccccccc33")).toBeUndefined();
  });
});

describe("parseBootedIphone", () => {
  const listing = `== Devices ==
-- iOS 26.1 --
    iPhone 17 Pro (154FBC53-8AB2-40DA-9374-B005D4EE3257) (Booted)
-- tvOS 26.1 --
    Apple TV 4K (3rd generation) (878BC338-C5C2-4ADB-B5FB-7C7D689366A4) (Booted)
`;

  it("returns the iPhone and not the Apple TV", () => {
    expect(parseBootedIphone(listing)).toBe(
      "154FBC53-8AB2-40DA-9374-B005D4EE3257",
    );
  });

  it("returns nothing when no iPhone is booted", () => {
    expect(parseBootedIphone("-- tvOS 26.1 --\n")).toBeUndefined();
  });
});

describe("pickEmulator", () => {
  const devices = [
    { serial: "2G97C5ZH3Q018L", tv: false },
    { serial: "emulator-5554", tv: true },
    { serial: "emulator-5556", tv: false },
  ];

  it("picks an emulator of the wanted kind", () => {
    expect(pickEmulator(devices, true)).toBe("emulator-5554");
    expect(pickEmulator(devices, false)).toBe("emulator-5556");
  });

  it("never picks a physical device", () => {
    expect(
      pickEmulator([{ serial: "2G97C5ZH3Q018L", tv: false }], false),
    ).toBeUndefined();
  });
});

describe("hashFiles", () => {
  it("does not depend on the order of the files", () => {
    const a = { path: "a", content: "1" };
    const b = { path: "b", content: "2" };
    expect(hashFiles([a, b])).toBe(hashFiles([b, a]));
  });

  it("changes when a file does", () => {
    expect(hashFiles([{ path: "a", content: "1" }])).not.toBe(
      hashFiles([{ path: "a", content: "2" }]),
    );
  });

  it("tells a moved boundary apart", () => {
    expect(hashFiles([{ path: "a", content: "bc" }])).not.toBe(
      hashFiles([{ path: "ab", content: "c" }]),
    );
  });
});

describe("keys", () => {
  it("shortens a sha to eight characters", () => {
    expect(shortSha("0123456789abcdef")).toBe("01234567");
  });

  it("keys the noise run by the build and the flows", () => {
    expect(noiseKey("0123456789abcdef", "ffffffffffff")).toBe(
      "01234567-ffffffff",
    );
  });

  it("knows the four platforms", () => {
    expect(["ios", "android", "android-tv", "apple-tv"].every(isPlatform)).toBe(
      true,
    );
    expect(isPlatform("roku")).toBe(false);
  });
});
