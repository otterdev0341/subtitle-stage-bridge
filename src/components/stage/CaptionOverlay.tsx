import { useEffect, useState, type CSSProperties } from "react";
import { captionIsVisible, defaultCaption, type CaptionTrack } from "@/lib/captions";
import { CaptionLines } from "./CaptionLines";

export function CaptionOverlay({ track }: { track: CaptionTrack | undefined }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (!track?.expiresAt || track.held || track.liveTranslation) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(0, track.expiresAt - Date.now()) + 10,
    );
    return () => window.clearTimeout(timer);
  }, [track]);
  const visible = !!track && captionIsVisible(track, now);
  const [retained, setRetained] = useState(visible ? track : undefined);
  const animation = track?.style.animation ?? "typewriter";
  useEffect(() => {
    if (visible) {
      setRetained(track);
      return;
    }
    if (animation === "none") {
      setRetained(undefined);
      return;
    }
    const timer = window.setTimeout(() => setRetained(undefined), 300);
    return () => window.clearTimeout(timer);
  }, [track, visible, animation]);
  const shown = visible ? track : animation === "none" ? undefined : retained;
  if (!shown || !shown.text) return null;
  const appearance = { ...defaultCaption().style, ...shown.style };
  const isTop = appearance.position === "top";
  const style: CSSProperties & { "--caption-lines": number } = {
    ...(isTop
      ? { top: `${appearance.bottom}%`, bottom: "auto" }
      : { bottom: `${appearance.bottom}%` }),
    fontSize: `${appearance.fontSize / 19.2}cqw`,
    background: `rgb(14 28 23 / ${Math.max(appearance.background - 6, 45)}%)`,
    "--caption-lines": appearance.maxLines,
  };
  return (
    <div
      className={`control-caption caption-${animation}${visible ? "" : " caption-exiting"}${appearance.showLogo ? " has-logo" : ""}`}
      style={style}
    >
      {appearance.showLogo && (
        <div className="control-caption-logo-slot" aria-hidden="true">
          <img src="/subtitle-logo.png" alt="Subtitle Logo" className="control-caption-logo" />
        </div>
      )}
      <div className="control-caption-body">
        {appearance.bilingual && shown.source && (
          <CaptionLines
            key={`source-${shown.sourceLanguage}`}
            original
            text={shown.source}
            lang={shown.sourceLanguage}
            segment={shown.segmentId}
            live={!!shown.liveTranslation}
            animation={animation}
            maxLines={appearance.maxLines}
          />
        )}
        <CaptionLines
          key={`target-${shown.targetLanguage}`}
          text={shown.text}
          lang={shown.targetLanguage}
          segment={shown.segmentId}
          live={!!shown.liveTranslation}
          animation={animation}
          maxLines={appearance.maxLines}
        />
      </div>
    </div>
  );
}
