import { fireEvent, render, screen } from "@testing-library/react-native";
import { Card } from "./Card";
import type { CardData } from "./CardData";

jest.mock("./CardArtwork", () => ({
  CardArtwork: () => null,
}));

describe("Card", () => {
  const baseCard: CardData = {
    id: "item-123",
    title: "Inception",
    subtitle: "Sci-Fi",
    imageUrl: "https://example.com/poster.jpg",
  };

  test("calls onPress with card.id when pressed", async () => {
    const onPress = jest.fn();
    await render(<Card card={baseCard} kind='wide' onPress={onPress} />);

    fireEvent.press(screen.getByText("Inception"));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledWith("item-123");
  });

  test("calls onLongPress with card.id when long-pressed", async () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    await render(
      <Card
        card={baseCard}
        kind='wide'
        onPress={onPress}
        onLongPress={onLongPress}
      />,
    );

    fireEvent(screen.getByText("Inception"), "longPress");
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledWith("item-123");
  });

  test("does not re-render when slots identity changes", async () => {
    const onPress = jest.fn();
    let renderCount = 0;

    const slot1 = {
      footer: () => {
        renderCount++;
        return null;
      },
    };
    const slot2 = {
      footer: () => {
        renderCount++;
        return null;
      },
    };

    const { rerender } = await render(
      <Card card={baseCard} kind='wide' onPress={onPress} slots={slot1} />,
    );

    expect(renderCount).toBe(1);

    await rerender(
      <Card card={baseCard} kind='wide' onPress={onPress} slots={slot2} />,
    );

    expect(renderCount).toBe(1);
  });
});
