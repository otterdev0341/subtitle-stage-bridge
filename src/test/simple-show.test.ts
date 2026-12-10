import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIMPLE_SHOW,
  captionsShown,
  loadSimpleShow,
  pickProjectorScreen,
  projectorWindowFeatures,
  reduceSimpleShow,
  saveSimpleShow,
  simpleActionForKey,
} from "@/lib/simple-show";
import { parseRoomView, roomPath } from "@/lib/room-links";

const screen = (isPrimary: boolean, availLeft: number) => ({
  isPrimary,
  availLeft,
  availTop: 0,
  availWidth: 1920,
  availHeight: 1080,
});

describe("simple present mode", () => {
  it("maps 1–4 to the four layouts, B to hold and C to captions", () => {
    expect(simpleActionForKey("Digit1")).toEqual({ type: "layout", layout: "bottom" });
    expect(simpleActionForKey("Digit2")).toEqual({ type: "layout", layout: "top" });
    expect(simpleActionForKey("Numpad3")).toEqual({ type: "layout", layout: "side" });
    expect(simpleActionForKey("Digit4")).toEqual({ type: "layout", layout: "none" });
    expect(simpleActionForKey("KeyB")).toEqual({ type: "toggle-hold" });
    expect(simpleActionForKey("KeyC")).toEqual({ type: "toggle-captions" });
    expect(simpleActionForKey("Digit5")).toBeNull();
    // S stays with the translation panel (language swap); it must not be taken here.
    expect(simpleActionForKey("KeyS")).toBeNull();
  });

  it("hides captions while held, when switched off, or in the no-caption layout", () => {
    expect(captionsShown(DEFAULT_SIMPLE_SHOW)).toBe(true);
    expect(captionsShown(reduceSimpleShow(DEFAULT_SIMPLE_SHOW, { type: "toggle-hold" }))).toBe(
      false,
    );
    expect(captionsShown(reduceSimpleShow(DEFAULT_SIMPLE_SHOW, { type: "toggle-captions" }))).toBe(
      false,
    );
    expect(
      captionsShown(reduceSimpleShow(DEFAULT_SIMPLE_SHOW, { type: "layout", layout: "none" })),
    ).toBe(false);
  });

  it("remembers layout and captions per room but never resumes on hold", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    saveSimpleShow("r1", { layout: "side", held: true, captionsOn: false }, storage);
    expect(loadSimpleShow("r1", storage)).toEqual({
      layout: "side",
      held: false,
      captionsOn: false,
    });
    expect(loadSimpleShow("r2", storage)).toEqual(DEFAULT_SIMPLE_SHOW);
    store.set("relay-simple-show-r3", "{broken");
    expect(loadSimpleShow("r3", storage)).toEqual(DEFAULT_SIMPLE_SHOW);
  });

  it("places the projector window on the first non-primary screen", () => {
    const external = screen(false, 1920);
    expect(pickProjectorScreen([screen(true, 0), external])).toBe(external);
    expect(pickProjectorScreen([screen(true, 0)])).toBeNull();
    expect(projectorWindowFeatures(external)).toBe("popup,left=1920,top=0,width=1920,height=1080");
    expect(projectorWindowFeatures(null)).toBe("popup,width=1280,height=720");
  });

  it("links to the present view as its own owner page", () => {
    expect(roomPath("abc", "present")).toBe("/room/abc?view=present");
    expect(parseRoomView({ view: "present" })).toBe("present");
  });
});
