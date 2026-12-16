import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { TVServerIcon } from "@/components/login/TVServerIcon";
import { TVUserIcon } from "@/components/login/TVUserIcon";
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

const shadows = () =>
  screen.container.queryAll(
    (node) => StyleSheet.flatten(node.props.style)?.shadowOpacity > 0,
  );

test("only the protected account badge casts a resting shadow", async () => {
  await render(
    <TVUserIcon username='Ada' securityType='pin' onPress={jest.fn()} />,
  );
  expect(shadows()).toHaveLength(1);
  const [badge] = shadows();
  expect(badge).toHaveStyle({ backgroundColor: "#e6e6e6" });
  const name = screen.getByText("Ada");
  await fireEvent(name, "focus");
  expect(shadows()).toHaveLength(2);
  expect(badge).toHaveStyle({ backgroundColor: "#fff" });
  await fireEvent(name, "blur");
  expect(shadows()).toHaveLength(1);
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
  expect(shadows()).toHaveLength(1);
  const [owner] = shadows();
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
  expect(shadows()).toHaveLength(0);
});
