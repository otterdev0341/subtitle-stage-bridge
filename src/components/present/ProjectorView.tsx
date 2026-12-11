import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { CaptionOverlay } from "@/components/stage/CaptionOverlay";
import { HoldSlide } from "@/components/stage/HoldSlide";
import { defaultCaption, type CaptionTrack } from "@/lib/captions";
import { captionsShown, type SimpleShow } from "@/lib/simple-show";
import type { HoldTexts } from "@/lib/stage-layout";

/**
 * Height of a top/bottom caption strip that always fits the caption box, in cqw so it scales with
 * the projector. Lines × line-height, plus the original-language lines when bilingual, plus padding.
 */
export function captionStripHeight(style = defaultCaption().style): string {
  const em = style.fontSize / 19.2;
  const lines = style.maxLines * 1.45 + (style.bilingual ? style.maxLines * 1.45 * 0.72 + 0.2 : 0);
  return `${((lines + 0.6 + 0.9) * em).toFixed(2)}cqw`;
}

/**
 * What the projector shows in simple mode: the captured slides, plus a caption
 * strip above, below or beside them so captions never cover slide content.
 */
export function ProjectorView({
  stream,
  caption,
  show,
  holdTexts,
  className = "",
}: {
  stream: MediaStream | null;
  caption: CaptionTrack | undefined;
  show: SimpleShow;
  holdTexts: HoldTexts;
  className?: string;
}) {
  const video = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (stream) void el.play?.()?.catch(() => {});
  }, [stream, show.held]);
  const track = useMemo(() => {
    if (!caption || !captionsShown(show)) return undefined;
    // The side column is narrow, so it holds more (shorter) lines.
    return show.layout === "side"
      ? { ...caption, style: { ...caption.style, maxLines: 8 } }
      : caption;
  }, [caption, show]);
  return (
    <div className={`present-proj ${className}`} data-layout={show.layout}>
      {show.held ? (
        <HoldSlide id="wait" texts={holdTexts} />
      ) : (
        <>
          <div className="present-proj-slide">
            <video ref={video} autoPlay muted playsInline />
            {!stream && <p className="present-proj-empty">ยังไม่ได้แชร์จอ</p>}
          </div>
          {show.layout !== "none" && (
            <div
              className="present-proj-strip"
              aria-live="polite"
              style={
                show.layout === "side"
                  ? undefined
                  : ({ "--strip-height": captionStripHeight(caption?.style) } as CSSProperties)
              }
            >
              <CaptionOverlay track={track} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
