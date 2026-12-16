import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CaptionOverlay } from "@/components/stage/CaptionOverlay";
import { captionDelta, planCaptionLines } from "@/lib/caption-lines";
import { defaultCaption, publishLiveCaption } from "@/lib/captions";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("plans full words and punctuation using measured widths, including Thai without spaces", () => {
  const wrap = (text: string, lang: string, width: number) =>
    planCaptionLines(text, lang, width, (s) => s.length).map(({ start, end }) =>
      text.slice(start, end),
    );
  expect(wrap("one two three.", "en", 7)).toEqual(["one two", "three."]);
  expect(wrap("one two.", "en", 7)).toEqual(["one", "two."]);
  expect(wrap("สวัสดีครับทุกท่าน", "th", 6)).toEqual(["สวัสดี", "ครับ", "ทุก", "ท่าน"]);
  expect(wrap("first\nsecond", "en", 6)).toEqual(["first", "second"]);
  expect(wrap("abcdefghij", "en", 4)).toEqual(["abcd", "efgh", "ij"]);
  expect(wrap("👩‍💻👩‍💻", "en", 5)).toEqual(["👩‍💻", "👩‍💻"]);
});

it("keeps only the new suffix from a rolling translation snapshot", () => {
  expect(captionDelta("a b c", "b c d")).toBe(" d");
  expect(captionDelta("สวัสดี ครับ", "ครับ วันนี้")).toBe(" วันนี้");
  expect(captionDelta("a b c", "cafe")).toBe(" cafe");
  expect(captionDelta("abc", "abcdef")).toBe("def");
  expect(captionDelta("abc", "abc")).toBe("");
});

function mockSevenCharacterRow() {
  vi.useFakeTimers();
  const style = window.getComputedStyle;
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) =>
    el.classList.contains("control-caption-main")
      ? ({ width: "8px" } as CSSStyleDeclaration)
      : style(el),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    measureText: (s: string) => ({ width: s.length }),
  } as CanvasRenderingContext2D);
}

it.each(["typewriter", "fill-fade"] as const)(
  "preflights and rolls one row without clearing the preceding row in %s",
  (animation) => {
    mockSevenCharacterRow();
    const track = defaultCaption();
    track.style.animation = animation;
    const first = publishLiveCaption(track, "", "one two red fox");
    const { container, rerender } = render(<CaptionOverlay track={first} />);
    const visible = () => Array.from(container.querySelectorAll(".caption-row:not([aria-hidden])"));
    const rows = () => visible().map((el) => el.textContent);
    expect(rows()).toEqual(["one"]);
    act(() => vi.advanceTimersByTime(250));
    expect(rows()).toEqual(["one two"]);
    act(() => vi.advanceTimersByTime(369));
    expect(rows()).toEqual(["one two"]);
    act(() => vi.advanceTimersByTime(1));
    expect(rows()).toEqual(["one two", "red"]);
    const red = visible()[1];
    // A transport update drops the entire first clause while "fox" is still pending.
    const second = publishLiveCaption(first, "", "red fox blue");
    rerender(<CaptionOverlay track={second} />);
    expect(rows()).toEqual(["one two", "red"]);
    act(() => vi.advanceTimersByTime(250));
    expect(rows()).toEqual(["one two", "red fox"]);
    act(() => vi.advanceTimersByTime(370));
    expect(rows()).toEqual(["red fox", "blue"]);
    expect(visible()[0]).toBe(red);
    expect(container.querySelector(".caption-rows")?.getAttribute("style")).toContain("translateY");
    const third = publishLiveCaption(second, "", "sky");
    rerender(<CaptionOverlay track={third} />);
    expect(rows()).toEqual(["red fox", "blue"]);
    act(() => vi.advanceTimersByTime(370));
    expect(rows()).toEqual(["blue", "sky"]);
  },
);

it("keeps the current row when the local history is pruned during a long event", () => {
  mockSevenCharacterRow();
  const track = defaultCaption();
  track.style.maxLines = 1;
  const word = (index: number) => "word" + String(index).padStart(3, "0");
  let current = publishLiveCaption(track, "", word(0));
  const view = render(<CaptionOverlay track={current} />);
  const row = () => view.container.querySelector(".caption-row:not([aria-hidden])");
  for (let i = 1; i <= 140; i += 2) {
    const before = row();
    current = publishLiveCaption(current, "", [word(i - 1), word(i), word(i + 1)].join(" "));
    view.rerender(<CaptionOverlay track={current} />);
    expect(row()).toBe(before);
    expect(row()?.textContent).toBe(word(i - 1));
    act(() => vi.advanceTimersByTime(370));
    expect(row()?.textContent).toBe(word(i));
    act(() => vi.advanceTimersByTime(370));
    expect(row()?.textContent).toBe(word(i + 1));
  }
});
