import { act, render } from "@testing-library/react-native";
import { createStore, Provider } from "jotai";
import { Text } from "react-native";
import { useScaledTVSizes } from "@/constants/TVSizes";
import { useScaledTVTypography } from "@/constants/TVTypography";
import { settingsAtom, TVTypographyScale } from "@/utils/atoms/settings";

// Every TV card and row reads these. Reading `useSettings()` re-rendered all
// of them on any settings write, and the Settings page writes on its first
// visit: Home then took 1.4 s to draw again on an Apple TV HD.
const renders = { typography: 0, sizes: 0 };

const Probe = () => {
  renders.typography++;
  const typography = useScaledTVTypography();
  return <Text>{typography.body}</Text>;
};

const SizesProbe = () => {
  renders.sizes++;
  const sizes = useScaledTVSizes();
  return <Text>{sizes.posters.poster}</Text>;
};

beforeEach(() => {
  renders.typography = 0;
  renders.sizes = 0;
});

const setup = async () => {
  const store = createStore();
  store.set(settingsAtom, { tvTypographyScale: TVTypographyScale.Default });
  await render(
    <Provider store={store}>
      <Probe />
      <SizesProbe />
    </Provider>,
  );
  return store;
};

test("does not re-render when another setting changes", async () => {
  const store = await setup();
  const before = { ...renders };

  await act(async () => {
    store.set(settingsAtom, {
      tvTypographyScale: TVTypographyScale.Default,
      showHomeBackdrop: false,
    });
  });

  expect(renders).toEqual(before);
});

test("re-renders when the scale changes", async () => {
  const store = await setup();
  const before = { ...renders };

  await act(async () => {
    store.set(settingsAtom, { tvTypographyScale: TVTypographyScale.Large });
  });

  expect(renders.typography).toBeGreaterThan(before.typography);
  expect(renders.sizes).toBeGreaterThan(before.sizes);
});
