import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Expand, Minus, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBroadcastSession } from "@/lib/use-broadcast-session";
import { defaultCaption, type CaptionTrack } from "@/lib/captions";
import { CaptionOverlay } from "./CaptionOverlay";

type BgMode = "dark" | "chroma" | "light";

/**
 * Standalone realtime caption window: receives Program captions over the room
 * signaling channel and renders them full-bleed for a second monitor, LED ticker,
 * or OBS browser source. Never captures or sends audio.
 */
export function CaptionOutputRoom({ roomId }: { roomId: string }) {
  const session = useBroadcastSession(roomId);
  const { start, stop } = session;
  const ref = useRef<HTMLElement | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [bg, setBg] = useState<BgMode>("dark");
  const [fontScale, setFontScale] = useState(1);

  useEffect(() => {
    void start("translation-display");
    return stop;
  }, [start, stop]);

  useEffect(() => {
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void ref.current?.requestFullscreen();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code === "KeyF" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const rawTrack = session.layout?.captions;
  const track: CaptionTrack | undefined = rawTrack
    ? {
        ...rawTrack,
        style: {
          ...defaultCaption().style,
          ...rawTrack.style,
          fontSize: Math.round((rawTrack.style.fontSize ?? 48) * fontScale),
          background: bg === "chroma" ? 75 : bg === "light" ? 8 : rawTrack.style.background,
        },
      }
    : undefined;

  return (
    <main
      ref={ref}
      className={`caption-standalone is-${bg}`}
      style={{ "--caption-standalone-scale": fontScale } as CSSProperties}
    >
      <header className="caption-standalone-bar">
        <span className={`deck-status-pill${session.connected ? " is-online" : " is-offline"}`}>
          <span className={`control-source-dot${session.connected ? " is-online" : ""}`} />
          {session.connected ? "ซับแปลสด Realtime · เชื่อมต่อแล้ว" : "กำลังเชื่อมต่อห้อง…"}
        </span>
        <div className="caption-standalone-tools">
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="ลดขนาดตัวอักษร"
            onClick={() => setFontScale((s) => Math.max(0.6, Math.round((s - 0.15) * 100) / 100))}
          >
            <Minus size={14} /> A
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="เพิ่มขนาดตัวอักษร"
            onClick={() => setFontScale((s) => Math.min(2.2, Math.round((s + 0.15) * 100) / 100))}
          >
            <Plus size={14} /> A
          </Button>
          {fontScale !== 1 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="รีเซ็ตขนาด"
              onClick={() => setFontScale(1)}
            >
              <RotateCcw size={13} />
            </Button>
          )}
          <div className="caption-standalone-bg" role="group" aria-label="พื้นหลังหน้าต่างซับ">
            {(
              [
                ["dark", "พื้นมืด"],
                ["chroma", "Chroma เขียว"],
                ["light", "พื้นสว่าง"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`kv-filter-pill${bg === id ? " is-active" : ""}`}
                onClick={() => setBg(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <Button type="button" size="sm" onClick={toggleFullscreen}>
            <Expand size={14} /> {fullscreen ? "ออกเต็มจอ" : "เต็มจอ (F)"}
          </Button>
        </div>
      </header>

      <div className="caption-standalone-stage" aria-live="polite">
        {track && track.visible && track.text ? (
          <CaptionOverlay track={track} />
        ) : (
          <p className="caption-standalone-wait">
            {!session.connected
              ? "กำลังเชื่อมต่อห้องถ่ายทอดสด…"
              : track && !track.visible
                ? "ซับถูกปิดการแสดงผลชั่วคราวจากห้องควบคุม"
                : "พร้อมรับคำแปลสดแบบ Realtime — เริ่มพูดที่ห้องควบคุมได้เลย"}
          </p>
        )}
      </div>
    </main>
  );
}
