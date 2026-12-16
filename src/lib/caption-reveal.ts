import { useLayoutEffect, useRef, useState } from "react";

/**
 * Live captions arrive a phrase at a time. Showing each phrase at once reads as jumpy, so the
 * overlay reveals the new words gently at a calm reading pace, speeding up only when it falls behind.
 */
export const REVEAL_WORDS_PER_SECOND = 4;
/** Catch-up budget for a burst, excluding brief pauses at line breaks. */
export const REVEAL_MAX_LAG_MS = 8000;

/** Where to continue revealing `target`, given what is already on screen. */
export function resumePoint(shown: string, target: string): number {
  if (!shown) return 0;
  if (target.startsWith(shown)) return shown.length;
  // The rolling line dropped its oldest clause: find where the visible tail continues.
  // The longest visible tail (at least 6 characters) that the new text still contains.
  for (let len = Math.min(shown.length, 60); len >= 6; len--) {
    const at = target.lastIndexOf(shown.slice(-len));
    if (at >= 0) return at + len;
  }
  return target.length;
}

/** Word ends after `from`, so a reveal never splits a word (Thai has no spaces, so use Intl). */
export function wordStops(text: string, from: number, lang?: string): number[] {
  const stops: number[] = [];
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Segmenter) {
    for (const s of new Segmenter(lang || undefined, { granularity: "word" }).segment(text)) {
      const end = s.index + s.segment.length;
      if (end > from && s.isWordLike !== false && /\S/.test(s.segment)) stops.push(end);
    }
  } else {
    const re = /\S+/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const end = m.index + m[0].length;
      if (end > from) stops.push(end);
    }
  }
  // Keep trailing punctuation with the preceding word when measuring and typing.
  for (let i = 0; i < stops.length; i++) {
    let end = stops[i]!;
    while (end < text.length && /[.,!?;:%…。，！？、”’»)]/.test(text[end]!)) end++;
    stops[i] = end;
  }
  if (stops.at(-1) !== text.length && text.length > from) stops.push(text.length);
  return stops;
}

/** Milliseconds until the next word, given how many words are still waiting. */
export function revealDelay(waiting: number): number {
  const steady = 1000 / REVEAL_WORDS_PER_SECOND;
  return Math.max(185, Math.min(steady, REVEAL_MAX_LAG_MS / Math.max(1, waiting)));
}

/**
 * The part of `text` to show now. A new `segment` starts fully shown (the overlay's own entrance
 * animation covers it); words added to the same segment are revealed one at a time.
 */
export function useRevealedText(text: string, segment: string, lang?: string): string {
  return useTypewriterReveal(text, segment, lang, false).text;
}

/**
 * Calm broadcast-style word reveal: keeps already-read words (`settled`) completely static and
 * gently fades in only the newly revealed word (`fresh`) without remounting or blinking cursors.
 */
export function useTypewriterReveal(
  text: string,
  segment: string,
  lang?: string,
  revealNewSegment = false,
  offset = 0,
  lineEnds?: readonly number[],
): { settled: string; fresh: string; freshKey: number; text: string; typing: boolean } {
  const [state, setState] = useState(() => ({
    offset,
    settled: revealNewSegment ? "" : text,
    fresh: "",
    freshKey: 0,
  }));
  const [typing, setTyping] = useState(false);
  const shownRef = useRef(revealNewSegment ? "" : text);
  const segmentRef = useRef(segment);
  const offsetRef = useRef(offset);
  const keyRef = useRef(0);
  // Revisions may arrive faster than a word can be read. Keep the next beat
  // across effect cleanups so a busy stream cannot postpone it indefinitely.
  const nextBeat = useRef<number | null>(null);
  useLayoutEffect(() => {
    const trimmed = offset - offsetRef.current;
    offsetRef.current = offset;
    if (trimmed > 0) shownRef.current = shownRef.current.slice(trimmed);
    const isNewSegment = segmentRef.current !== segment;
    if (isNewSegment) {
      nextBeat.current = null;
      segmentRef.current = segment;
      if (!revealNewSegment) {
        shownRef.current = text;
        setState({ offset, settled: text, fresh: "", freshKey: ++keyRef.current });
        setTyping(false);
        return;
      }
      shownRef.current = "";
    }
    let from = isNewSegment ? 0 : resumePoint(shownRef.current, text);
    const breaks = new Set(lineEnds);
    const stops = wordStops(text, from, lang);
    // A URL or other oversized token may span several measured rows.
    for (const end of breaks) {
      if (end > from && !stops.includes(end)) stops.push(end);
    }
    if (breaks.size) stops.sort((a, b) => a - b);
    if (!stops.length) {
      nextBeat.current = null;
      const full = text.slice(0, from);
      shownRef.current = full;
      setState({ offset, settled: full, fresh: "", freshKey: keyRef.current });
      setTyping(false);
      return;
    }
    // Never replace a legible line with an opacity-zero first word.
    if ((isNewSegment || !shownRef.current) && stops.length > 0) {
      const firstEnd = stops.shift()!;
      const firstWord = text.slice(0, firstEnd);
      from = firstEnd;
      shownRef.current = firstWord;
      setState({ offset, settled: firstWord, fresh: "", freshKey: ++keyRef.current });
    } else {
      const base = text.slice(0, from);
      shownRef.current = base;
      setState({ offset, settled: base, fresh: "", freshKey: keyRef.current });
    }
    if (!stops.length) {
      nextBeat.current = null;
      setTyping(false);
      return;
    }
    setTyping(true);
    let timer = 0;
    // Keep a fixed cadence for this batch. For large bursts reveal several
    // whole words per beat, so the entire batch fits in the lag budget.
    const interval = Math.floor(revealDelay(stops.length));
    const total = stops.length;
    const beats = Math.min(total, Math.floor(REVEAL_MAX_LAG_MS / interval));
    let beat = 0;
    const schedule = () => {
      const now = Date.now();
      const pause = breaks.has(from) ? 120 : 0;
      nextBeat.current = Math.min(nextBeat.current ?? Infinity, now + interval + pause);
      timer = window.setTimeout(step, Math.max(0, nextBeat.current - now));
    };
    const step = () => {
      nextBeat.current = null;
      // Distribute extra words across a large burst rather than doubling the
      // speed for the entire paragraph as soon as it exceeds the budget.
      const batch = Math.floor((++beat * total) / beats) - Math.floor(((beat - 1) * total) / beats);
      let take = 1;
      while (take < batch && take < stops.length && !breaks.has(stops[take - 1]!)) take++;
      const next = stops.splice(0, take).at(-1);
      if (next === undefined) {
        setTyping(false);
        return;
      }
      const prev = from;
      from = next;
      const settled = text.slice(0, prev);
      const fresh = text.slice(prev, next);
      shownRef.current = settled + fresh;
      setState({ offset, settled, fresh, freshKey: ++keyRef.current });
      if (stops.length) {
        schedule();
      } else {
        setTyping(false);
      }
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [text, segment, lang, revealNewSegment, offset, lineEnds]);
  // Align the render immediately when the caller prunes offscreen rows. Waiting
  // for the layout effect would briefly use the old length and remount the visible row.
  const removed = Math.max(0, offset - state.offset);
  const settled = state.settled.slice(removed);
  const fresh = state.fresh.slice(Math.max(0, removed - state.settled.length));
  return {
    settled,
    fresh,
    freshKey: state.freshKey,
    text: settled + fresh,
    typing,
  };
}
