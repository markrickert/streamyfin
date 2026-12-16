import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet, Text } from "react-native";
import { Button } from "@/components/Button";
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

const shadows = () =>
  screen.container.queryAll(
    (node) => StyleSheet.flatten(node.props.style)?.shadowOpacity > 0,
  );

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
      expect(surface).toHaveStyle({
        backgroundColor: "#ffffff",
        shadowOpacity: 0.5,
      });
    } else {
      expect(shadows()).toHaveLength(0);
      expect(surface).toHaveStyle({ borderColor: "rgba(255, 255, 255, 0.9)" });
      expect(StyleSheet.flatten(surface?.props.style).backgroundColor).toMatch(
        /^rgba/,
      );
    }
    await fireEvent(label, "blur");
    expect(shadows()).toHaveLength(0);
  },
);

test("logout casts its glow from the opaque red fill", async () => {
  await render(<TVLogoutButton onPress={jest.fn()} />);
  const label = screen.getByText("home.settings.log_out_button");
  await fireEvent(label, "focus");
  expect(label.parent).toHaveStyle({
    shadowOpacity: 0.6,
    backgroundColor: "#ef4444",
  });
  await fireEvent(label, "blur");
  expect(shadows()).toHaveLength(0);
});

test.each(["android", "ios"] as const)(
  "shared TV actions keep a fixed border on %s",
  async (OS) => {
    stubReactNative({ OS, isTV: true });
    await render(
      <Button color='black' onPress={jest.fn()}>
        Retry
      </Button>,
    );
    const label = screen.getByText("Retry");
    expect(label.parent).toHaveStyle({ borderWidth: scaleSize(2) });
    await fireEvent(label, "focus");
    expect(shadows()).toHaveLength(0);
    expect(label.parent).toHaveStyle({
      borderWidth: scaleSize(2),
      borderColor: "#fff",
    });
  },
);
