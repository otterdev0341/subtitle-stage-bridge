export type CaptionStyle = {
  fontSize: number;
  maxLines: number;
  bottom: number;
  background: number;
  bilingual: boolean;
  readingSeconds: number;
  position?: "bottom" | "top";
  showLogo?: boolean;
  animation?: "none" | "fade" | "fill-fade" | "typewriter";
};
export type CaptionTrack = {
  sequence: number;
  segmentId: string;
  revision: number;
  source: string;
  text: string;
  sourceLanguage: string;
  targetLanguage: string;
  visible: boolean;
  held: boolean;
  liveTranslation?: boolean;
  /** Program geometry survives silent turns, outages and empty text while subtitles are enabled. */
  reserveSpace?: boolean;
  expiresAt: number | null;
  style: CaptionStyle;
};
export const defaultCaption = (): CaptionTrack => ({
  sequence: 0,
  segmentId: "",
  revision: 0,
  source: "",
  text: "",
  sourceLanguage: "th",
  targetLanguage: "en",
  visible: true,
  held: false,
  expiresAt: null,
  style: {
    fontSize: 48,
    maxLines: 2,
    bottom: 6,
    background: 85,
    bilingual: false,
    readingSeconds: 12,
    position: "bottom",
    showLogo: true,
    animation: "typewriter",
  },
});
/**
 * True when `next` grows the caption already on screen (the live rolling line), so the overlay
 * appends words in place instead of replaying its entrance animation (which reads as flicker).
 */
export function continuesCaption(current: CaptionTrack, next: string, now = Date.now()): boolean {
  const shown = current.text.trim();
  const incoming = next.trim();
  if (!shown || !incoming || !captionIsVisible(current, now)) return false;
  if (incoming.startsWith(shown)) return true;
  const tailLen = Math.min(shown.length, 48);
  if (tailLen >= 6 && incoming.includes(shown.slice(-tailLen))) return true;
  for (let len = Math.min(shown.length, 32); len >= 6; len -= 3) {
    if (incoming.includes(shown.slice(-len))) return true;
  }
  return false;
}
export function publishCaption(
  current: CaptionTrack,
  source: string,
  text: string,
  now = Date.now(),
): CaptionTrack {
  const same = continuesCaption(current, text, now);
  return {
    ...current,
    sequence: current.sequence + 1,
    liveTranslation: false,
    segmentId: same ? current.segmentId : crypto.randomUUID(),
    revision: same ? current.revision + 1 : 0,
    source: source.slice(0, 2000),
    text: text.slice(0, 2000),
    expiresAt: current.style.readingSeconds ? now + current.style.readingSeconds * 1000 : null,
  };
}
/** A pending translation or a socket handover must not collapse the caption strip. */
export function publishLiveCaption(
  current: CaptionTrack,
  source: string,
  text: string,
  now = Date.now(),
): CaptionTrack {
  if (!text.trim()) return current;
  return {
    ...publishCaption(current, source, text, now),
    liveTranslation: true,
    reserveSpace: true,
    expiresAt: null,
  };
}

export function finishLiveCaption(current: CaptionTrack, now = Date.now()): CaptionTrack {
  if (!current.liveTranslation) return current;
  const seconds = current.style.readingSeconds;
  return {
    ...current,
    liveTranslation: false,
    sequence: current.sequence + 1,
    expiresAt: seconds ? now + seconds * 1000 : null,
  };
}

export function captionIsVisible(track: CaptionTrack, now = Date.now()) {
  return (
    track.visible &&
    !!track.text &&
    (track.held ||
      track.liveTranslation === true ||
      track.expiresAt === null ||
      now < track.expiresAt)
  );
}
