import { wordStops } from "./caption-reveal";

export type CaptionLine = { start: number; end: number };

// A transport snapshot contains only the newest clauses. Preserve earlier rows locally
// even when the sender drops a clause in the middle of a displayed line.
export function captionDelta(previous: string, next: string): string {
  if (next.startsWith(previous)) return next.slice(previous.length);
  for (let i = previous.indexOf(" "); i !== -1; i = previous.indexOf(" ", i + 1)) {
    const tail = previous.slice(i + 1);
    if (next.startsWith(tail) && (next.length === tail.length || /\s/.test(next[tail.length]!))) {
      return next.slice(tail.length);
    }
  }
  return " " + next;
}

// Plan whole words before revealing them. Offsets refer to the original string so
// pending words and already displayed lines keep their identity when the window rolls.
export function planCaptionLines(
  text: string,
  lang: string,
  width: number,
  measure: (text: string) => number,
): CaptionLine[] {
  if (!width) return [{ start: 0, end: text.length }];
  const lines: CaptionLine[] = [];
  let start = 0;
  const push = (end: number) => {
    lines.push({ start, end });
    start = end;
  };
  for (const paragraph of text.split("\n")) {
    const base = start;
    let previous = base;
    for (const stop of wordStops(paragraph, 0, lang)) {
      const end = base + stop;
      if (measure(text.slice(start, end).trimEnd()) > width) {
        if (previous > start) push(previous);
        while (start < end && /\s/.test(text[start]!)) start++;
        // An unbroken URL can exceed even an empty row. Keep combining marks,
        // Thai vowels and joined emoji together when a word must be split.
        if (measure(text.slice(start, end)) > width) {
          const token = text.slice(start, end);
          const parts =
            typeof Intl.Segmenter === "function"
              ? Array.from(new Intl.Segmenter(lang || undefined).segment(token), (s) => s.segment)
              : Array.from(token);
          let cursor = start;
          for (const part of parts) {
            if (cursor > start && measure(text.slice(start, cursor + part.length)) > width)
              push(cursor);
            cursor += part.length;
          }
        }
      }
      previous = end;
    }
    push(base + paragraph.length);
    start++; // explicit newline
  }
  return lines;
}
