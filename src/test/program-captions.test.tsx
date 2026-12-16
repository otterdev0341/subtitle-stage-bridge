import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defaultLayout,
  normalizeLayout,
  applyTemplate,
  BUILT_IN_TEMPLATES,
} from "@/lib/stage-layout";
import { sceneIsDirty, showOnlyDeck, takeScene } from "@/lib/program-state";
import {
  captionIsVisible,
  defaultCaption,
  finishLiveCaption,
  publishCaption,
  publishLiveCaption,
} from "@/lib/captions";
import { CaptionOverlay } from "@/components/stage/CaptionOverlay";
import { StageCanvas } from "@/components/stage/StageCanvas";
import { defaultStageTimer } from "@/lib/stage-timer";
import { emptyStreams } from "@/lib/sources";
import { parseRoomView, roomInviteUrl } from "@/lib/room-links";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
describe("Preview and Program", () => {
  it("commits geometry only on TAKE and preserves live emergency state and captions", () => {
    const program = {
      ...defaultLayout(),
      blackout: true,
      captions: publishCaption(defaultCaption(), "สวัสดี", "Hello"),
    };
    const draft = structuredClone(program);
    draft.layers.presentation.x = 20;
    draft.blackout = false;
    draft.captions.text = "obsolete draft";
    expect(program.layers.presentation.x).toBe(0);
    expect(sceneIsDirty(program, draft)).toBe(true);
    const taken = takeScene(program, draft);
    expect(taken.layers.presentation.x).toBe(20);
    expect(taken.blackout).toBe(true);
    expect(taken.captions?.text).toBe("Hello");
    expect(sceneIsDirty(taken, draft)).toBe(false);
    draft.layers.presentation.x = 40;
    expect(taken.layers.presentation.x).toBe(20);
  });
  it("switches LIVE to the selected deck only without changing its saved geometry", () => {
    const original = {
      ...defaultLayout(),
      hold: { id: "wait" as const, target: "stage" as const },
      blackout: true,
      deckStandby: { translation: true },
      captions: publishCaption(defaultCaption(), "ต้นฉบับ", "Keep captions"),
    };
    original.layers["source-c"].visible = true;
    const next = showOnlyDeck(original, "translation");
    expect(next.layers.presentation.visible).toBe(false);
    expect(next.layers.translation.visible).toBe(true);
    expect(next.layers["source-c"].visible).toBe(false);
    expect(next.layers.translation).toEqual({
      ...original.layers.translation,
      visible: true,
    });
    expect(next.hold).toBeNull();
    expect(next.blackout).toBe(false);
    expect(next.deckStandby?.translation).toBe(false);
    expect(next.captions).toBe(original.captions);
  });
  it("selection never makes a pending scene and old layouts migrate with the extra decks hidden", () => {
    const original = defaultLayout();
    const selected = { ...original, activeLayer: "source-e" as const };
    expect(sceneIsDirty(original, selected)).toBe(false);
    const old = structuredClone(original);
    delete (old.layers as Partial<typeof old.layers>)["source-c"];
    const migrated = normalizeLayout(old);
    expect(migrated.layers["source-c"].visible).toBe(false);
    expect(migrated.layers.presentation).toEqual(original.layers.presentation);
    const five = applyTemplate(migrated, BUILT_IN_TEMPLATES.at(-1)!);
    expect(Object.keys(five.layers)).toHaveLength(7);
    expect(five.layers["source-f"].visible).toBe(false);
    expect(five.layers["source-g"].visible).toBe(false);
  });
});
describe("caption presentation", () => {
  it.each(["presentation", "stage"] as const)(
    "keeps independent captions visible over a %s hold / KV slide unless blacked out",
    (target) => {
      const layout = {
        ...defaultLayout(),
        captions: {
          ...publishCaption(defaultCaption(), "ต้นฉบับ", "Independent subtitle"),
          style: { ...defaultCaption().style, animation: "none" as const },
        },
        hold: { id: "wait" as const, target },
      };
      render(<StageCanvas layout={layout} streams={emptyStreams()} caption="" editable={false} />);
      expect(!!screen.queryByText("Independent subtitle")).toBe(true);
    },
  );
  it("renders text subtitles alongside an active B video stream", () => {
    const streams = emptyStreams();
    streams.translation = {} as MediaStream;
    render(
      <StageCanvas
        layout={{
          ...defaultLayout(),
          captions: {
            ...publishCaption(defaultCaption(), "ต้นฉบับ", "Alongside B"),
            style: { ...defaultCaption().style, animation: "none" as const },
          },
        }}
        streams={streams}
        caption=""
        editable={false}
      />,
    );
    expect(screen.getByText("Alongside B")).toBeTruthy();
  });
  it("keeps presentation full-screen when captions are off/empty and docks with fixed line height when visible", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const empty = defaultCaption();
    empty.text = "";
    empty.visible = false;
    empty.style.maxLines = 3;
    const layout = { ...defaultLayout(), captions: empty };
    const view = render(
      <StageCanvas layout={layout} streams={emptyStreams()} caption="" editable={false} />,
    );
    expect(view.container.querySelector(".relay-stage-caption-dock")).toBeNull();

    const visible = publishCaption(
      { ...empty, visible: true },
      "ต้นฉบับ",
      "A much longer translated caption",
      1000,
    );
    view.rerender(
      <StageCanvas
        layout={{ ...layout, captions: visible }}
        streams={emptyStreams()}
        caption=""
        editable={false}
      />,
    );
    const dock = view.container.querySelector<HTMLElement>(".relay-stage-caption-dock");
    expect(dock).not.toBeNull();
    expect(dock?.style.getPropertyValue("--caption-lines")).toBe("3");

    view.rerender(
      <StageCanvas
        layout={{ ...layout, captions: { ...visible, visible: false } }}
        streams={emptyStreams()}
        caption=""
        editable={false}
      />,
    );
    expect(view.container.querySelector(".relay-stage-caption-dock")).toBeNull();
  });
  it("expires text at a shared timestamp, while hold and hide remain independent", () => {
    const track = publishCaption(defaultCaption(), "หนึ่ง", "One", 1000);
    expect(captionIsVisible(track, 1001)).toBe(true);
    expect(captionIsVisible(track, 14000)).toBe(false);
    expect(captionIsVisible({ ...track, held: true }, 14000)).toBe(true);
    expect(captionIsVisible({ ...track, held: true, visible: false }, 14000)).toBe(false);
  });
  it("removes expired captions from the DOM and retains held text", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const track = publishCaption(defaultCaption(), "ต้นฉบับ", "Subtitle", 1000);
    const view = render(<CaptionOverlay track={track} />);
    expect(screen.getByText("Subtitle")).toBeTruthy();
    act(() => vi.advanceTimersByTime(13000));
    act(() => vi.advanceTimersByTime(300));
    expect(screen.queryByText("Subtitle")).toBeNull();
    view.rerender(<CaptionOverlay track={{ ...track, held: true }} />);
    expect(screen.getByText("Subtitle")).toBeTruthy();
  });
  it("creates ordered segments and clears them without forcing visibility", () => {
    const first = publishCaption({ ...defaultCaption(), visible: false }, "A", "B");
    const clear = publishCaption(first, "", "");
    expect(clear.sequence).toBe(first.sequence + 1);
    expect(clear.segmentId).not.toBe(first.segmentId);
    expect(clear.visible).toBe(false);
    expect(captionIsVisible(clear)).toBe(false);
  });
});
it("retains all source and Presenter invitation roles", () => {
  expect(parseRoomView({ view: "source", slot: "E" })).toBe("source-e");
  expect(parseRoomView({ view: "presenter" })).toBe("presenter");
  expect(roomInviteUrl("https://relay.example", "room", "source-d")).toBe(
    "https://relay.example/room/room?view=source&slot=D",
  );
});

it("keeps the same live subtitle and dock through silence and expires only after stop", () => {
  vi.useFakeTimers();
  const now = Date.now();
  const base = defaultCaption();
  base.style.readingSeconds = 1;
  base.style.animation = "none";
  const track = publishLiveCaption(base, "สวัสดี", "Hello", now);
  const view = (captions: typeof track) => (
    <StageCanvas
      layout={{ ...defaultLayout(), captions }}
      streams={emptyStreams()}
      caption=""
      editable={false}
    />
  );
  const { container, rerender } = render(view(track));
  const strip = container.querySelector(".relay-stage-caption-dock");
  act(() => vi.advanceTimersByTime(25000));
  expect(strip).toHaveTextContent("Hello");
  const next = publishLiveCaption(track, "สวัสดีทุกคน", "Hello everyone");
  expect(next.segmentId).toBe(track.segmentId);
  rerender(view(next));
  expect(container.querySelector(".relay-stage-caption-dock")).toBe(strip);
  expect(strip).toHaveTextContent("Hello everyone");
  expect(captionIsVisible({ ...next, visible: false })).toBe(false);
  const manual = publishCaption(next, "", "Announcement");
  expect(finishLiveCaption(manual)).toBe(manual);
  expect(captionIsVisible(manual, Date.now() + 1001)).toBe(false);
  rerender(view(finishLiveCaption(next)));
  act(() => vi.advanceTimersByTime(1100));
  expect(screen.queryByText("Hello everyone")).toBeNull();
  expect(container.querySelector(".relay-stage-caption-dock")).toBe(strip);
  rerender(view({ ...next, visible: false }));
  expect(container.querySelector(".relay-stage-caption-dock")).toBeNull();
});

it("reserves a translated slide before speech, across a lost connection and after replay with a corner clock", () => {
  vi.useFakeTimers();
  const track = { ...defaultCaption(), reserveSpace: true };
  const layout = {
    ...defaultLayout(),
    timer: { ...defaultStageTimer(), visible: true, mode: "clock" as const },
  };
  const renderStage = (captions: typeof track | ReturnType<typeof defaultCaption>) => (
    <StageCanvas
      layout={{ ...layout, captions }}
      streams={emptyStreams()}
      caption=""
      editable={false}
    />
  );
  const { container, rerender } = render(renderStage(track));
  const dock = container.querySelector(".relay-stage-caption-dock");
  const slide = container.querySelector(".relay-stage-dock-viewport");
  expect(dock).not.toBeNull();
  const published = publishLiveCaption(track, "สวัสดี", "Welcome");
  rerender(renderStage(published));
  rerender(renderStage(JSON.parse(JSON.stringify(finishLiveCaption(published)))));
  act(() => vi.advanceTimersByTime(30000));
  expect(container.querySelector(".relay-stage-caption-dock")).toBe(dock);
  expect(container.querySelector(".relay-stage-dock-viewport")).toBe(slide);
  expect(container.querySelector(".relay-stage-box")).toHaveClass("has-caption-dock");
  expect(screen.getAllByRole("timer")).toHaveLength(1);
  rerender(renderStage(publishLiveCaption(published, "กลับมา", "Back online")));
  expect(container.querySelector(".relay-stage-caption-dock")).toBe(dock);
  rerender(renderStage({ ...published, visible: false }));
  expect(container.querySelector(".relay-stage-caption-dock")).toBeNull();
});
