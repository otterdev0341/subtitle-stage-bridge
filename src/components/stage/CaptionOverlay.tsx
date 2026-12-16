import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { captionIsVisible, defaultCaption, type CaptionTrack } from "@/lib/captions";
import { useTypewriterReveal } from "@/lib/caption-reveal";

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
  const isTypewriter = animation === "typewriter";
  const revealed = useTypewriterReveal(
    isTypewriter ? (shown?.text ?? "") : "",
    shown?.segmentId ?? "",
    shown?.targetLanguage,
    isTypewriter,
  );
  const revealedSource = useTypewriterReveal(
    isTypewriter && shown?.style.bilingual ? shown.source : "",
    shown?.segmentId ?? "",
    shown?.sourceLanguage,
    isTypewriter,
  );
  const mainTextRef = useRef<HTMLParagraphElement | null>(null);
  const sourceTextRef = useRef<HTMLParagraphElement | null>(null);
  useLayoutEffect(() => {
    for (const el of [mainTextRef.current, sourceTextRef.current]) {
      if (el && el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight;
    }
  }, [revealed.text, revealedSource.text, shown?.text, shown?.source]);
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
          <p ref={sourceTextRef} lang={shown.sourceLanguage} className="control-caption-original">
            {isTypewriter ? (
              <>
                {revealedSource.settled}
                {revealedSource.fresh && (
                  <span key={revealedSource.freshKey} className="caption-fresh-word">
                    {revealedSource.fresh}
                  </span>
                )}
              </>
            ) : (
              shown.source
            )}
          </p>
        )}
        <p ref={mainTextRef} lang={shown.targetLanguage} className="control-caption-main">
          {isTypewriter ? (
            <>
              {revealed.settled}
              {revealed.fresh && (
                <span key={revealed.freshKey} className="caption-fresh-word">
                  {revealed.fresh}
                </span>
              )}
            </>
          ) : (
            shown.text
          )}
        </p>
      </div>
    </div>
  );
}
