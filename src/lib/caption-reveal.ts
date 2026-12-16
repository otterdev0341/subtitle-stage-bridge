import { useEffect, useRef, useState } from "react";

/**
 * Live captions arrive a phrase at a time. Showing each phrase at once reads as jumpy, so the
 * overlay reveals the new words gently at a calm reading pace, speeding up only when it falls behind.
 */
export const REVEAL_WORDS_PER_SECOND = 6;
/** Never lag more than this behind the newest words. */
export const REVEAL_MAX_LAG_MS = 1600;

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
  if (stops.at(-1) !== text.length && text.length > from) stops.push(text.length);
  return stops;
}

/** Milliseconds until the next word, given how many words are still waiting. */
export function revealDelay(waiting: number): number {
  const steady = 1000 / REVEAL_WORDS_PER_SECOND;
  return Math.max(55, Math.min(steady, REVEAL_MAX_LAG_MS / Math.max(1, waiting)));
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
): { settled: string; fresh: string; freshKey: number; text: string; typing: boolean } {
  const [state, setState] = useState(() => ({
    settled: revealNewSegment ? "" : text,
    fresh: "",
    freshKey: 0,
  }));
  const [typing, setTyping] = useState(false);
  const shownRef = useRef(revealNewSegment ? "" : text);
  const segmentRef = useRef(segment);
  const keyRef = useRef(0);
  // Revisions may arrive faster than a word can be read. Keep the next beat
  // across effect cleanups so a busy stream cannot postpone it indefinitely.
  const nextBeat = useRef<number | null>(null);
  useEffect(() => {
    const isNewSegment = segmentRef.current !== segment;
    if (isNewSegment) {
      nextBeat.current = null;
      segmentRef.current = segment;
      if (!revealNewSegment) {
        shownRef.current = text;
        setState({ settled: text, fresh: "", freshKey: ++keyRef.current });
        setTyping(false);
        return;
      }
      shownRef.current = "";
    }
    let from = isNewSegment ? 0 : resumePoint(shownRef.current, text);
    const stops = wordStops(text, from, lang);
    if (!stops.length) {
      nextBeat.current = null;
      const full = text.slice(0, from);
      shownRef.current = full;
      setState({ settled: full, fresh: "", freshKey: keyRef.current });
      setTyping(false);
      return;
    }
    // Show first word gently on a new segment or fresh mount so the box never appears empty.
    if ((isNewSegment || !shownRef.current) && stops.length > 0) {
      const firstEnd = stops.shift()!;
      const firstWord = text.slice(0, firstEnd);
      from = firstEnd;
      shownRef.current = firstWord;
      setState({ settled: "", fresh: firstWord, freshKey: ++keyRef.current });
    } else {
      const base = text.slice(0, from);
      shownRef.current = base;
      setState({ settled: base, fresh: "", freshKey: keyRef.current });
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
    const batch = Math.ceil(stops.length / Math.floor(REVEAL_MAX_LAG_MS / interval));
    const schedule = () => {
      const now = Date.now();
      nextBeat.current = Math.min(nextBeat.current ?? Infinity, now + interval);
      timer = window.setTimeout(step, Math.max(0, nextBeat.current - now));
    };
    const step = () => {
      nextBeat.current = null;
      const next = stops.splice(0, batch).at(-1);
      if (next === undefined) {
        setTyping(false);
        return;
      }
      const prev = from;
      from = next;
      const settled = text.slice(0, prev);
      const fresh = text.slice(prev, next);
      shownRef.current = settled + fresh;
      setState({ settled, fresh, freshKey: ++keyRef.current });
      if (stops.length) {
        schedule();
      } else {
        setTyping(false);
      }
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [text, segment, lang, revealNewSegment]);
  return {
    settled: state.settled,
    fresh: state.fresh,
    freshKey: state.freshKey,
    text: state.settled + state.fresh,
    typing,
  };
}
