import { useEffect, useRef, useState } from "react";

/**
 * Live captions arrive a phrase at a time. Showing each phrase at once reads as jumpy, so the
 * overlay reveals the new words one by one at a steady pace, speeding up when it falls behind.
 */
export const REVEAL_WORDS_PER_SECOND = 7;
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
  return Math.max(30, Math.min(steady, REVEAL_MAX_LAG_MS / Math.max(1, waiting)));
}

/**
 * The part of `text` to show now. A new `segment` starts fully shown (the overlay's own entrance
 * animation covers it); words added to the same segment are revealed one at a time.
 */
export function useRevealedText(text: string, segment: string, lang?: string): string {
  return useTypewriterReveal(text, segment, lang, false).text;
}

/**
 * Smooth typewriter reveal that paces words steadily (catching up when behind) and optionally
 * types from the first word of a brand-new segment as well as appended words.
 */
export function useTypewriterReveal(
  text: string,
  segment: string,
  lang?: string,
  revealNewSegment = false,
): { text: string; typing: boolean } {
  const [shown, setShown] = useState(() => (revealNewSegment ? "" : text));
  const [typing, setTyping] = useState(false);
  const shownRef = useRef(revealNewSegment ? "" : text);
  const segmentRef = useRef(segment);
  useEffect(() => {
    const isNewSegment = segmentRef.current !== segment;
    if (isNewSegment) {
      segmentRef.current = segment;
      if (!revealNewSegment) {
        shownRef.current = text;
        setShown(text);
        setTyping(false);
        return;
      }
      shownRef.current = "";
    }
    let from = isNewSegment ? 0 : resumePoint(shownRef.current, text);
    const stops = wordStops(text, from, lang);
    if (!stops.length) {
      shownRef.current = text.slice(0, from);
      setShown(shownRef.current);
      setTyping(false);
      return;
    }
    // Show first word immediately on a new segment or fresh mount so the box never appears empty.
    if ((isNewSegment || !shownRef.current) && stops.length > 0) {
      from = stops.shift()!;
    }
    shownRef.current = text.slice(0, from);
    setShown(shownRef.current);
    if (!stops.length) {
      setTyping(false);
      return;
    }
    setTyping(true);
    let timer = 0;
    const step = () => {
      const next = stops.shift();
      if (next === undefined) {
        setTyping(false);
        return;
      }
      from = next;
      shownRef.current = text.slice(0, from);
      setShown(shownRef.current);
      if (stops.length) {
        timer = window.setTimeout(step, revealDelay(stops.length));
      } else {
        setTyping(false);
      }
    };
    timer = window.setTimeout(step, revealDelay(stops.length));
    return () => window.clearTimeout(timer);
  }, [text, segment, lang, revealNewSegment]);
  return { text: shown, typing };
}
