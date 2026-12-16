import { describe, expect, it } from "vitest";
import { SOURCES, deckLabel, sourceTitle } from "@/lib/sources";
import { commandForKey, reduceShowCommand, toggleTarget } from "@/lib/show-controls";
import { deckStandbyImage, defaultLayout } from "@/lib/stage-layout";
import { parseRoomView, roomPath } from "@/lib/room-links";

describe("Stage decks", () => {
  it("names seven decks and keeps custom names next to the deck number", () => {
    expect(SOURCES.map((s) => deckLabel(s.id))).toEqual([
      "Deck 1",
      "Deck 2",
      "Deck 3",
      "Deck 4",
      "Deck 5",
      "Deck 6",
      "Deck 7",
    ]);
    expect(sourceTitle("source-c")).toBe("Deck 3");
    expect(sourceTitle("source-c", "Source C")).toBe("Deck 3");
    expect(sourceTitle("source-c", "กล้องเวที")).toBe("Deck 3 · กล้องเวที");
  });

  it("toggles decks 6 and 7 from the toolbar keys without taking F (full screen)", () => {
    expect(toggleTarget("toggleF")).toBe("source-f");
    expect(toggleTarget("toggleG")).toBe("source-g");
    expect(commandForKey({ key: "g", code: "KeyG" })).toBe("toggleF");
    expect(commandForKey({ key: "j", code: "KeyJ" })).toBe("toggleG");
    expect(commandForKey({ key: "f", code: "KeyF" })).toBeUndefined();
    const layout = defaultLayout();
    const shown = reduceShowCommand(layout, "toggleG");
    expect(shown.layers["source-g"].visible).toBe(!layout.layers["source-g"].visible);
  });

  it("keeps sender links for the new decks", () => {
    const path = roomPath("11111111-1111-4111-8111-111111111111", "source-g");
    expect(path).toContain("slot=G");
    expect(parseRoomView({ view: "source", slot: "G" })).toBe("source-g");
  });

  it("shows a deck's standby image when parked or when its feed is missing", () => {
    const layout = { holdImages: { "source-d": "https://img/d.png" }, deckStandby: {} };
    expect(deckStandbyImage(layout, "source-d", true)).toBeUndefined();
    expect(deckStandbyImage(layout, "source-d", false)).toBe("https://img/d.png");
    expect(
      deckStandbyImage({ ...layout, deckStandby: { "source-d": true } }, "source-d", true),
    ).toBe("https://img/d.png");
    expect(deckStandbyImage(layout, "source-c", false)).toBeUndefined();
  });

  it("returning to LIVE releases every parked deck", () => {
    const layout = { ...defaultLayout(), deckStandby: { "source-d": true } };
    expect(reduceShowCommand(layout, "live").deckStandby).toEqual({});
  });
});
