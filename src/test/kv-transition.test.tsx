import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StageCanvas } from "@/components/stage/StageCanvas";
import { defaultLayout, type StageLayout } from "@/lib/stage-layout";

const pending = new Map<string, (ok: boolean) => void>();
vi.mock("@/lib/kv-preload", () => ({
  isKvImageReady: () => false,
  ensureKvImageLoaded: (url: string) =>
    new Promise<boolean>((resolve) => pending.set(url, resolve)),
}));

afterEach(() => {
  cleanup();
  pending.clear();
  vi.useRealTimers();
});

function stage(name: string | null, image?: string) {
  const layout: StageLayout = {
    ...defaultLayout(),
    holdImages: { title: "unrelated.png" },
    hold: name
      ? {
          id: "title",
          target: "stage",
          kvId: name,
          customTitle: name,
          customImage: image,
        }
      : null,
  };
  return <StageCanvas layout={layout} editable={false} caption="" streams={{}} />;
}

it("keeps the outgoing KV through a slow decode and ignores an earlier image finishing last", async () => {
  vi.useFakeTimers();
  const view = render(stage("Text only"));
  expect(view.getByText("Text only")).toBeVisible();
  view.rerender(stage("First", "first.png"));
  view.rerender(stage("Second", "second.png"));
  expect(view.getByText("Text only")).toBeVisible();
  await act(async () => pending.get("second.png")!(true));
  await act(async () => pending.get("first.png")!(true));
  act(() => vi.advanceTimersByTime(600));
  expect(view.getByRole("img", { name: "Second" })).toHaveAttribute("src", "second.png");
  expect(view.queryByText("Text only")).toBeNull();
  expect(view.queryByAltText("First")).toBeNull();
});

it("uses the selected title on image failure and never revives a cleared request", async () => {
  vi.useFakeTimers();
  const view = render(stage(null));
  view.rerender(stage("Broken", "bad.png"));
  await act(async () => pending.get("bad.png")!(false));
  expect(view.getByText("Broken")).toBeVisible();
  view.rerender(stage("Pending", "pending.png"));
  view.rerender(stage(null));
  await act(async () => pending.get("pending.png")!(true));
  act(() => vi.advanceTimersByTime(600));
  expect(view.container.querySelector(".relay-stage-hold-full")).toBeNull();
});
