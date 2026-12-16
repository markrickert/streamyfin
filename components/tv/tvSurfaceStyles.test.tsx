import { render, screen } from "@testing-library/react-native";
import { Badge } from "@/components/Badge";
import { Input } from "@/components/common/Input";
import { GenreTags } from "@/components/GenreTags";
import { stubReactNative } from "@/test-utils/reactNative";
import { trackBlurViews } from "@/test-utils/stubModules";

jest.mock("@/constants/TVTypography", () => ({
  useScaledTVTypography: () => ({ body: 28, callout: 20 }),
}));
jest.mock("expo-glass-effect", () => ({
  isLiquidGlassAvailable: () => false,
  isGlassEffectAPIAvailable: () => false,
}));

const metadata = (
  <>
    <Badge text='PG' />
    <GenreTags genres={["Drama", "Comedy"]} />
  </>
);

test.each(["ios", "android"] as const)(
  "TV metadata on %s draws without live blur",
  async (OS) => {
    stubReactNative({ OS, isTV: true });
    const blur = trackBlurViews();
    await render(metadata);
    expect(screen.getByText("PG")).toBeTruthy();
    expect(screen.getByText("Drama")).toBeTruthy();
    expect(screen.getByText("Comedy")).toBeTruthy();
    expect(blur).not.toHaveBeenCalled();
  },
);

test("a shared input on Apple TV uses the same static surface as Android TV", async () => {
  stubReactNative({ OS: "ios", isTV: true });
  const blur = trackBlurViews();
  await render(<Input placeholder='Search' />);
  expect(screen.getByPlaceholderText("Search")).toBeTruthy();
  expect(blur).not.toHaveBeenCalled();
});

test("iOS phones without Liquid Glass still use the glass fallback", async () => {
  stubReactNative({ OS: "ios", isTV: false });
  const blur = trackBlurViews();
  await render(metadata);
  expect(blur).toHaveBeenCalledTimes(3);
});
