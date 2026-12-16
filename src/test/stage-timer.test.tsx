import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { defaultStageTimer, readStageTimer, updateStageTimer } from "@/lib/stage-timer";
import { defaultLayout } from "@/lib/stage-layout";
import { StageCanvas } from "@/components/stage/StageCanvas";
import { emptyStreams } from "@/lib/sources";
import { defaultCaption } from "@/lib/captions";
import { takeScene } from "@/lib/program-state";
import { reduceShowCommand } from "@/lib/show-controls";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it("preserves partial seconds on pause, clamps to zero and restarts at the chosen duration", () => {
  const initial = updateStageTimer(defaultStageTimer(), { type: "duration", seconds: 3601 }, 0);
  const started = updateStageTimer(initial, { type: "toggle" }, 100);
  expect(readStageTimer(started, 100).text).toBe("01:00:01");
  expect(readStageTimer(started, 1100).text).toBe("01:00:00");
  const paused = updateStageTimer(started, { type: "toggle" }, 1650);
  expect(readStageTimer(paused, 50000)).toMatchObject({ text: "01:00:00", paused: true });
  const resumed = updateStageTimer(paused, { type: "toggle" }, 50000);
  expect(readStageTimer(resumed, 50450).text).toBe("59:59");
  const end = 50000 + 3601000 - 1550;
  expect(readStageTimer(resumed, end - 60000)).toMatchObject({ tone: "warning", text: "01:00" });
  expect(readStageTimer(resumed, end - 10000)).toMatchObject({ tone: "danger", text: "00:10" });
  expect(readStageTimer(resumed, end + 70000)).toMatchObject({
    label: "หมดเวลา",
    text: "00:00",
    running: false,
  });
  expect(
    readStageTimer(updateStageTimer(resumed, { type: "toggle" }, end + 70000), end + 70000).text,
  ).toBe("01:00:01");
});
it("keeps two independent counters across visibility and Thai clock changes", () => {
  const t = Date.UTC(2026, 0, 1, 17);
  let timer = updateStageTimer(defaultStageTimer(), { type: "toggle" }, t);
  timer = updateStageTimer(timer, { type: "mode", mode: "stopwatch" }, t);
  timer = updateStageTimer(timer, { type: "toggle" }, t + 1000);
  timer = updateStageTimer(timer, { type: "mode", mode: "clock" }, t + 1100);
  expect(readStageTimer(timer, t + 1100).text).toBe("00:00:01");
  timer = updateStageTimer(timer, { type: "visibility" }, t + 1200);
  timer = updateStageTimer(timer, { type: "mode", mode: "stopwatch" }, t + 3100);
  expect(readStageTimer(timer, t + 3100).text).toBe("00:02");
  timer = updateStageTimer(timer, { type: "reset" }, t + 3500);
  expect(readStageTimer(timer, t + 6000).text).toBe("00:00");
  timer = updateStageTimer(timer, { type: "mode", mode: "countdown" }, t + 7000);
  expect(readStageTimer(timer, t + 7000).text).toBe("04:53");
});
it("shares the subtitle strip across TAKE and KV, catches up on replay and hides during blackout", () => {
  vi.useFakeTimers();
  const now = Date.now();
  const layout = {
    ...defaultLayout(),
    captions: {
      ...defaultCaption(),
      text: "Welcome",
      style: { ...defaultCaption().style, animation: "none" as const, position: "top" as const },
    },
    timer: updateStageTimer(
      { ...defaultStageTimer(), visible: true, placement: "strip" },
      { type: "toggle" },
      now,
    ),
  };
  const live = takeScene(reduceShowCommand(layout, "wait"), defaultLayout());
  const stream = emptyStreams();
  const view = (data: typeof live) => (
    <StageCanvas layout={data} streams={stream} caption="" editable={false} />
  );
  const { container, rerender } = render(view(live));
  const strip = container.querySelector(".is-caption-top .relay-stage-caption-dock.has-time");
  expect(strip).toHaveTextContent("Welcome");
  expect(strip).toHaveTextContent("05:00");
  act(() => vi.advanceTimersByTime(1000));
  expect(strip).toHaveTextContent("04:59");
  rerender(view(reduceShowCommand(live, "blackout")));
  expect(screen.queryByRole("timer")).toBeNull();
  vi.setSystemTime(now + 297000);
  rerender(view(JSON.parse(JSON.stringify(reduceShowCommand(live, "captions")))));
  expect(screen.getByRole("timer")).toHaveTextContent("00:03");
  expect(screen.queryByText("Welcome")).toBeNull();
  act(() => vi.advanceTimersByTime(3000));
  expect(screen.getByRole("timer")).toHaveTextContent("หมดเวลา00:00");
});

it("keeps the same video element when showing a timer over a deck without captions", () => {
  const streams = emptyStreams();
  streams.presentation = {} as MediaStream;
  const layout = defaultLayout();
  const { container, rerender } = render(
    <StageCanvas layout={layout} streams={streams} caption="" editable={false} />,
  );
  const video = container.querySelector("video");
  expect(video).toBeTruthy();
  rerender(
    <StageCanvas
      layout={{ ...layout, timer: { ...defaultStageTimer(), visible: true } }}
      streams={streams}
      caption=""
      editable={false}
    />,
  );
  expect(container.querySelector("video")).toBe(video);
  expect(container.querySelector(".relay-stage-caption-dock")).toBeNull();
  expect(container.querySelector(".stage-time-corner")).toHaveTextContent("05:00");
  expect(screen.getByRole("timer")).toHaveTextContent("05:00");
});

it.each(["stopwatch", "countdown"] as const)(
  "keeps %s running while toggling its title over full-size captioned slides",
  (mode) => {
    vi.useFakeTimers();
    const now = Date.now();
    const timer = updateStageTimer(
      { ...defaultStageTimer(), mode, visible: true },
      { type: "toggle" },
      now,
    );
    const hidden = updateStageTimer(timer, { type: "label" }, now + 500);
    const layout = {
      ...defaultLayout(),
      timer: hidden,
      captions: {
        ...defaultCaption(),
        text: "Live captions",
        style: { ...defaultCaption().style, animation: "none" as const },
      },
    };
    const { container } = render(
      <StageCanvas layout={layout} streams={emptyStreams()} caption="" editable={false} />,
    );
    expect(container.querySelector(".relay-stage-caption-dock")).toBeNull();
    expect(screen.getByText("Live captions")).toBeVisible();
    expect(screen.getByRole("timer").textContent).toMatch(/^\d{2}:\d{2}$/);
    act(() => vi.advanceTimersByTime(1500));
    expect(screen.getByRole("timer").textContent).toEqual(mode === "countdown" ? "04:59" : "00:01");
    expect(updateStageTimer(hidden, { type: "label" }, now + 1500)).toEqual(timer);
  },
);
