import { pluginLines, pluginScope } from "./lintProbes";

const PLUGIN = "./biome-plugins/dark-keyboard-on-text-input.grit";

const INPUT_CASES = `export const Bare = () => <TextInput value='x' />;
export const Dark = () => <TextInput keyboardAppearance='dark' value='x' />;
export const Multiline = () => (
  <TextInput
    value='x'
    onChangeText={() => {}}
  />
);
export const Sheet = () => <BottomSheetTextInput placeholder='y' />;
export const DarkSheet = () => <BottomSheetTextInput keyboardAppearance='dark' />;
export const Empty = () => <TextInput />;
export const AfterSpread = () => <TextInput {...props} keyboardAppearance='dark' />;
export const Wrapper = () => <Input value='x' />;
`;

const INPUT_FLAGGED = [1, 4, 9, 11];

// Every case in one Biome run. No probe goes under app/: Expo Router takes
// every file there for a route, for as long as it exists.
const lines = pluginLines([
  { dir: "components", name: "KeyboardProbe.tsx", content: INPUT_CASES },
  { dir: "components/tv", name: "TVKeyboardProbe.tsx", content: INPUT_CASES },
  { dir: "components", name: "KeyboardProbe.test.tsx", content: INPUT_CASES },
]);

describe("dark-keyboard-on-text-input", () => {
  it("flags every text input without a keyboardAppearance", () => {
    expect(lines["KeyboardProbe.tsx"]).toEqual(INPUT_FLAGGED);
  });

  // `Input` sets it itself, so its callers need not.
  it("leaves our own Input wrapper alone", () => {
    expect(lines["KeyboardProbe.tsx"]).not.toContain(13);
  });

  it("flags TV components too", () => {
    expect(lines["TVKeyboardProbe.tsx"]).toEqual(INPUT_FLAGGED);
  });

  it("leaves specs alone", () => {
    expect(lines["KeyboardProbe.test.tsx"]).toEqual([]);
  });

  // Read from the config, since a probe cannot go there.
  it("covers app/ too", () => {
    const { files, entry } = pluginScope(PLUGIN);
    expect(files).toContain(
      "{app,components,hooks,providers,utils,services}/**/*.{ts,tsx}",
    );
    expect(entry.includes).toEqual(["{app,components}/**"]);
  });
});
