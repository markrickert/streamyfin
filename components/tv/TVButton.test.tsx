import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet, Text } from "react-native";
import { Button } from "@/components/Button";
import {
  activeShadowOwners,
  inefficientShadowOwners,
} from "@/test-utils/nativeShadows";
import { stubReactNative } from "@/test-utils/reactNative";
import { scaleSize } from "@/utils/scaleSize";
import { TVLogoutButton } from "./settings/TVLogoutButton";
import { TVButton } from "./TVButton";

jest.mock(
  "@/providers/InactivityProvider",
  () => jest.requireActual("@/test-utils/stubModules").inactivityModule,
);
jest.mock(
  "@/constants/TVTypography",
  () => jest.requireActual("@/test-utils/stubModules").emptyTVTypographyModule,
);
jest.mock("@/hooks/useHaptic", () => ({ useHaptic: () => jest.fn() }));

test.each(["primary", "glass", "secondary", "warning"] as const)(
  "%s keeps its focus surface mounted",
  async (variant) => {
    await render(
      <TVButton variant={variant} onPress={jest.fn()}>
        <Text>Action</Text>
      </TVButton>,
    );
    const label = screen.getByText("Action");
    const surface = label.parent;
    const width = StyleSheet.flatten(surface?.props.style).borderWidth;
    await fireEvent(label, "focus");
    expect(screen.getByText("Action").parent).toBe(surface);
    expect(surface).toHaveStyle({ borderWidth: width });
    if (variant === "primary") {
      expect(inefficientShadowOwners()).toHaveLength(0);
      expect(surface).toHaveStyle({
        backgroundColor: "#ffffff",
        shadowOpacity: 0.5,
      });
    } else {
      expect(activeShadowOwners()).toHaveLength(0);
      expect(surface).toHaveStyle({ borderColor: "rgba(255, 255, 255, 0.9)" });
      expect(StyleSheet.flatten(surface?.props.style).backgroundColor).toMatch(
        /^rgba/,
      );
    }
    await fireEvent(label, "blur");
    expect(activeShadowOwners()).toHaveLength(0);
  },
);

test("logout casts its glow from the opaque red fill", async () => {
  await render(<TVLogoutButton onPress={jest.fn()} />);
  const label = screen.getByText("home.settings.log_out_button");
  await fireEvent(label, "focus");
  expect(inefficientShadowOwners()).toHaveLength(0);
  expect(label.parent).toHaveStyle({
    shadowOpacity: 0.6,
    backgroundColor: "#ef4444",
  });
  await fireEvent(label, "blur");
  expect(activeShadowOwners()).toHaveLength(0);
});

test.each([
  ["ios", undefined],
  ["android", "black"],
  ["ios", "white"],
] as const)(
  "shared TV actions preserve the login surface on %s with color %s",
  async (OS, color) => {
    stubReactNative({ OS, isTV: true });
    await render(
      <Button
        color={color}
        className='bg-neutral-800 border border-neutral-700'
      >
        Action
      </Button>,
    );
    const label = screen.getByText("Action");
    const surface = label.parent;
    const callerStyle = {
      backgroundColor: "#262626",
      borderTopColor: "#404040",
      borderTopWidth: 1,
    };
    expect(surface).toHaveStyle(callerStyle);
    const [ring] = screen.container.queryAll(
      (node) => node.props.pointerEvents === "none",
    );
    expect(ring).toHaveStyle({
      position: "absolute",
      borderColor: "transparent",
    });
    await fireEvent(label, "focus");
    expect(activeShadowOwners()).toHaveLength(0);
    expect(surface).toHaveStyle(callerStyle);
    expect(ring).toHaveStyle({
      borderWidth: scaleSize(2),
      borderColor: "#fff",
    });
    await fireEvent(label, "blur");
    expect(surface).toHaveStyle(callerStyle);
    expect(ring).toHaveStyle({ borderColor: "transparent" });
  },
);

test("a white TV button keeps its original fill and border width", async () => {
  stubReactNative({ OS: "ios", isTV: true });
  await render(<Button color='white'>Connect</Button>);
  const label = screen.getByText("Connect");
  expect(label.parent).toHaveStyle({
    backgroundColor: "#fff",
    borderTopWidth: 1,
  });
  await fireEvent(label, "focus");
  expect(label.parent).toHaveStyle({ borderTopWidth: 1 });
});
