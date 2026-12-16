import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { captionDelta, planCaptionLines } from "@/lib/caption-lines";
import { useTypewriterReveal } from "@/lib/caption-reveal";
import type { CaptionStyle } from "@/lib/captions";

type Props = {
  text: string;
  lang: string;
  segment: string;
  live: boolean;
  animation: CaptionStyle["animation"];
  maxLines: number;
  original?: boolean;
};

export function CaptionLines({ text, lang, segment, live, animation, maxLines, original }: Props) {
  const box = useRef<HTMLParagraphElement>(null);
  const stack = useRef<HTMLSpanElement>(null);
  const [metrics, setMetrics] = useState<{ width: number; measure: (s: string) => number }>();
  useLayoutEffect(() => {
    const el = box.current!;
    // Meeting can render in a projector window with its own fonts and viewport.
    const doc = el.ownerDocument;
    const win = doc.defaultView!;
    const update = () => {
      const style = win.getComputedStyle(el);
      const width = parseFloat(style.width);
      if (!width) return;
      const ctx = doc.createElement("canvas").getContext("2d");
      if (!ctx) return;
      ctx.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(" ");
      if ("letterSpacing" in ctx) ctx.letterSpacing = style.letterSpacing;
      setMetrics({ width: Math.max(1, width - 1), measure: (s) => ctx.measureText(s).width });
    };
    update();
    const observer = win.ResizeObserver && new win.ResizeObserver(update);
    observer?.observe(el);
    doc.fonts?.addEventListener("loadingdone", update);
    return () => {
      observer?.disconnect();
      doc.fonts?.removeEventListener("loadingdone", update);
    };
  }, []);

  const [feed, setFeed] = useState({ text, snapshot: text, live, segment, offset: 0 });
  const firstVisible = useRef(0);
  useLayoutEffect(() => {
    // Only trim complete rows that have left the screen. Never drop queued words
    // when a new Gemini clause arrives before the previous one has finished typing.
    const cut = firstVisible.current;
    setFeed((prior) => {
      if (prior.snapshot === text && prior.live === live && prior.segment === segment) return prior;
      if (prior.live && live) {
        const trim = prior.text.length > 512 ? cut : 0;
        return {
          text: prior.text.slice(trim) + captionDelta(prior.snapshot, text),
          snapshot: text,
          live,
          segment,
          offset: prior.offset + trim,
        };
      }
      if (prior.live && prior.snapshot === text && prior.segment === segment) return prior;
      return { text, snapshot: text, live, segment, offset: 0 };
    });
  }, [text, segment, live]);

  const paced = animation === "typewriter" || animation === "fill-fade";
  const lines = useMemo(
    () => planCaptionLines(feed.text, lang, metrics?.width ?? 0, metrics?.measure ?? (() => 0)),
    [feed.text, lang, metrics],
  );
  const lineEnds = useMemo(() => lines.slice(0, -1).map((line) => line.end), [lines]);
  const reveal = useTypewriterReveal(
    paced ? feed.text : "",
    feed.live ? "live" : feed.segment,
    lang,
    paced,
    feed.offset,
    paced ? lineEnds : undefined,
  );
  const length = paced ? Math.min(reveal.text.length, feed.text.length) : feed.text.length;
  const count = lines.filter((line) => line.start < length).length;
  const first = Math.max(0, count - maxLines);
  const start = lines[first]?.start ?? 0;
  const position = feed.offset + start;
  const last = useRef({ position, metrics, maxLines });
  useLayoutEffect(() => {
    firstVisible.current = start;
    const previous = last.current;
    last.current = { position, metrics, maxLines };
    const el = stack.current!;
    if (previous.position === position) return;
    if (
      first &&
      previous.position < position &&
      previous.metrics === metrics &&
      previous.maxLines === maxLines &&
      paced &&
      !el.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      // Keep the outgoing row in the clipped viewport until the next row slides in.
      const motion = el.animate?.(
        [{ transform: "translateY(0)" }, { transform: "translateY(-1.45em)" }],
        { duration: 190, easing: "cubic-bezier(.25,.7,.3,1)" },
      );
      return () => motion?.cancel();
    }
    return undefined;
  }, [position, start, metrics, maxLines, first, paced]);

  return (
    <p
      ref={box}
      lang={lang}
      className={original ? "control-caption-original" : "control-caption-main"}
    >
      <span
        ref={stack}
        className="caption-rows"
        style={{ transform: first ? "translateY(-1.45em)" : undefined }}
      >
        {lines.slice(Math.max(0, first - 1), count).map((line, i) => {
          const end = Math.min(line.end, length);
          const split = paced ? Math.max(line.start, Math.min(end, reveal.settled.length)) : end;
          return (
            <span
              className="caption-row"
              key={feed.offset + line.start}
              aria-hidden={(first > 0 && i === 0) || undefined}
            >
              {feed.text.slice(line.start, split)}
              {split < end && (
                <span key={reveal.freshKey} className="caption-fresh-word">
                  {feed.text.slice(split, end)}
                </span>
              )}
            </span>
          );
        })}
      </span>
    </p>
  );
}
