import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  REVEAL_MAX_LAG_MS,
  resumePoint,
  revealDelay,
  useRevealedText,
  wordStops,
} from "@/lib/caption-reveal";

afterEach(() => vi.useRealTimers());

describe("caption reveal", () => {
  it("continues after what is shown, also when the oldest clause scrolled off", () => {
    expect(resumePoint("Hello every", "Hello everyone today")).toBe(11);
    const shown = "first clause here. Hello everyone";
    expect(resumePoint(shown, "Hello everyone today we")).toBe("Hello everyone".length);
    expect(resumePoint("totally different", "new line")).toBe("new line".length);
  });

  it("stops only at word ends, including Thai without spaces", () => {
    expect(wordStops("Hello everyone today", 5, "en")).toEqual([14, 20]);
    const thai = "สวัสดีครับทุกท่าน";
    const stops = wordStops(thai, 0, "th");
    expect(stops.length).toBeGreaterThan(1);
    expect(stops.at(-1)).toBe(thai.length);
  });

  it("catches up faster when many words are waiting", () => {
    expect(revealDelay(1)).toBeGreaterThan(revealDelay(40));
    expect(revealDelay(40) * 40).toBeLessThanOrEqual(REVEAL_MAX_LAG_MS + 30 * 40);
  });

  it("shows a new segment at once and reveals added words one by one", () => {
    vi.useFakeTimers();
    let out = "";
    function Probe({ text, seg }: { text: string; seg: string }) {
      out = useRevealedText(text, seg, "en");
      return null;
    }
    const { rerender } = render(<Probe text="Hello everyone" seg="a" />);
    expect(out).toBe("Hello everyone");
    rerender(<Probe text="Hello everyone today we talk" seg="a" />);
    expect(out).toBe("Hello everyone");
    act(() => vi.advanceTimersByTime(249));
    expect(out).toBe("Hello everyone");
    act(() => vi.advanceTimersByTime(1));
    expect(out).toBe("Hello everyone today");
    act(() => vi.advanceTimersByTime(2000));
    expect(out).toBe("Hello everyone today we talk");
    rerender(<Probe text="Brand new line" seg="b" />);
    expect(out).toBe("Brand new line");
  });
});

it("advances under rapid revisions and catches up with a burst within the lag budget", () => {
  vi.useFakeTimers();
  let out = "";
  function Probe({ text }: { text: string }) {
    out = useRevealedText(text, "a", "en");
    return null;
  }
  const view = render(<Probe text="Start" />);
  let text = "Start";
  for (let i = 0; i < 12; i++) {
    text += ` word${i}`;
    view.rerender(<Probe text={text} />);
    act(() => vi.advanceTimersByTime(40));
  }
  expect(out).toBe("Start word0");
  act(() => vi.advanceTimersByTime(20));
  expect(out).toBe("Start word0 word1");
  text += " more".repeat(65);
  view.rerender(<Probe text={text} />);
  act(() => vi.advanceTimersByTime(REVEAL_MAX_LAG_MS));
  expect(out).toBe(text);
});
