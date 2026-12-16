import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { TVAddIcon } from "@/components/login/TVAddIcon";
import { TVBackIcon } from "@/components/login/TVBackIcon";
import { TVServerIcon } from "@/components/login/TVServerIcon";
import { TVUserIcon } from "@/components/login/TVUserIcon";
import {
  activeShadowOwners,
  inefficientShadowOwners,
} from "@/test-utils/nativeShadows";
import { stubReactNative } from "@/test-utils/reactNative";
import { scaleSize } from "@/utils/scaleSize";

jest.mock(
  "@/providers/InactivityProvider",
  () => jest.requireActual("@/test-utils/stubModules").inactivityModule,
);
jest.mock(
  "@/constants/TVTypography",
  () => jest.requireActual("@/test-utils/stubModules").emptyTVTypographyModule,
);

test.each([
  ["Add", TVAddIcon],
  ["Back", TVBackIcon],
] as const)(
  "the %s login action keeps a dashed ring without a shadow",
  async (_, Icon) => {
    await render(<Icon label='Action' onPress={jest.fn()} />);
    const label = screen.getByText("Action");
    const [ring] = screen.container.queryAll(
      (node) => StyleSheet.flatten(node.props.style)?.borderStyle === "dashed",
    );
    await fireEvent(label, "focus");
    expect(ring).toHaveStyle({ borderColor: "#fff" });
    expect(activeShadowOwners()).toHaveLength(0);
    await fireEvent(label, "blur");
    expect(screen.getByText("Action")).toBe(label);
    expect(activeShadowOwners()).toHaveLength(0);
  },
);

test("only the protected account badge casts a resting shadow", async () => {
  await render(
    <TVUserIcon username='Ada' securityType='pin' onPress={jest.fn()} />,
  );
  expect(activeShadowOwners()).toHaveLength(1);
  expect(inefficientShadowOwners()).toHaveLength(0);
  const [badge] = activeShadowOwners();
  expect(badge).toHaveStyle({ backgroundColor: "#e6e6e6" });
  const name = screen.getByText("Ada");
  await fireEvent(name, "focus");
  expect(activeShadowOwners()).toHaveLength(2);
  expect(inefficientShadowOwners()).toHaveLength(0);
  expect(badge).toHaveStyle({ backgroundColor: "#fff" });
  await fireEvent(name, "blur");
  expect(activeShadowOwners()).toHaveLength(1);
});

test("the server glow follows the circle and excludes the name", async () => {
  await render(
    <TVServerIcon
      name='Server'
      address='https://example.com'
      onPress={jest.fn()}
    />,
  );
  const label = screen.getByText("Server");
  await fireEvent(label, "focus");
  expect(activeShadowOwners()).toHaveLength(1);
  expect(inefficientShadowOwners()).toHaveLength(0);
  const [owner] = activeShadowOwners();
  expect(owner).toHaveStyle({
    borderRadius: scaleSize(140) / 2,
    width: scaleSize(140),
    height: scaleSize(140),
    backgroundColor: "#1a1a1a",
    shadowColor: "#fff",
  });
  expect(owner).not.toBe(label.parent);
  await fireEvent(label, "blur");
  expect(owner).toHaveStyle({ shadowOpacity: 0 });
});

test("Android TV keeps the avatar border without an opaque backing", async () => {
  stubReactNative({ OS: "android", isTV: true });
  await render(
    <TVUserIcon username='Ada' securityType='none' onPress={jest.fn()} />,
  );
  await fireEvent(screen.getByText("Ada"), "focus");
  const [avatar] = screen.container.queryAll(
    (node) => StyleSheet.flatten(node.props.style)?.borderColor === "#fff",
  );
  expect(avatar.parent).toHaveStyle({ backgroundColor: "transparent" });
  expect(activeShadowOwners()).toHaveLength(0);
});
