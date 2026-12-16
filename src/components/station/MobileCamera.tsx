import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Camera, CircleStop } from "lucide-react";
import { RelayBrand } from "@/components/RelayBrand";
import { Button } from "@/components/ui/button";
import { mobileCameraPeer } from "@/lib/mobile-camera";
import { joinMobileCamera } from "@/lib/room-guest.functions";
import { normalizePin } from "@/lib/room-pin";
import { deckLabel, type SourceId } from "@/lib/sources";

export function MobileCamera({
  roomId,
  deck,
  ticket,
}: {
  roomId: string;
  deck: SourceId;
  ticket: string;
}) {
  const [pin, setPin] = useState("");
  const [nickname, setNickname] = useState("");
  const [phase, setPhase] = useState<"idle" | "checking" | "permission" | "connecting" | "sending">(
    "idle",
  );
  const [error, setError] = useState("");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const release = useRef<() => void>(() => {});
  const pending = useRef(0);
  const cancelCapture = useCallback(() => {
    pending.current++;
    release.current();
    release.current = () => {};
  }, []);
  const stop = useCallback(
    (message = "") => {
      cancelCapture();
      setStream(null);
      setPhase("idle");
      setPin("");
      setError(message);
    },
    [cancelCapture],
  );
  useEffect(() => {
    const end = () => stop("หยุดส่งภาพแล้ว กรุณาสแกน QR ใหม่");
    window.addEventListener("pagehide", end);
    return () => {
      window.removeEventListener("pagehide", end);
      cancelCapture();
    };
  }, [cancelCapture, stop]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (phase !== "idle") return;
    if (pin.length !== 6) return setError("กรอก PIN ห้องให้ครบ 6 หลัก");
    const attempt = ++pending.current;
    setError("");
    setPhase("checking");
    try {
      const res = await joinMobileCamera({ data: { roomId, deck, ticket, pin } });
      if (attempt !== pending.current) return;
      if ("error" in res) return stop(res.error);
      setPin("");
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined")
        return stop("กรุณาเปิดลิงก์ใน Chrome ผ่าน HTTPS เพื่อใช้งานกล้อง");
      setPhase("permission");
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 24, max: 30 },
        },
      });
      const dispose = () => media.getTracks().forEach((t) => t.stop());
      if (attempt !== pending.current) return dispose();
      release.current = dispose;
      setStream(media);
      setPhase("connecting");
      for (const track of media.getVideoTracks())
        track.onended = () => {
          if (attempt === pending.current) stop("กล้องหยุดทำงาน กรุณาสแกน QR ใหม่");
        };
      release.current = mobileCameraPeer({
        topic: res.topic,
        source: { stream: media, nickname: nickname.trim() },
        onConnected: () => setPhase("sending"),
        onEnd: stop,
      });
    } catch (err) {
      if (attempt !== pending.current) return;
      stop(
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "กรุณาอนุญาตให้ Chrome ใช้กล้อง แล้วลองอีกครั้ง"
          : err instanceof DOMException
            ? "เปิดกล้องไม่ได้ ตรวจว่ามีแอปอื่นใช้กล้องอยู่หรือไม่"
            : "เชื่อมต่อห้องไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่",
      );
    }
  }
  return (
    <main className="room-unavailable mobile-camera">
      <section className="control-card">
        <div className="mobile-camera-brand">
          <RelayBrand />
        </div>
        <h1>กล้องมือถือ · {deckLabel(deck)}</h1>
        {phase === "idle" ? (
          <form onSubmit={submit}>
            <label className="camera-nickname">
              PIN ห้อง
              <input
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={pin}
                placeholder="6 หลัก"
                required
                aria-describedby="camera-help"
                onChange={(e) => setPin(normalizePin(e.target.value))}
              />
            </label>
            <label className="camera-nickname">
              ชื่อเล่นกล้อง (ไม่บังคับ)
              <input
                maxLength={32}
                autoComplete="off"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="เช่น หน้าเวที"
              />
            </label>
            <p id="camera-help">ใช้กล้องหลัง ส่งเฉพาะภาพโดยไม่เปิดไมค์</p>
            {error && <p role="alert">{error}</p>}
            <Button type="submit">
              <Camera />
              เริ่มส่งภาพ
            </Button>
          </form>
        ) : (
          <>
            {stream && (
              <video
                muted
                autoPlay
                playsInline
                ref={(el) => {
                  if (el && el.srcObject !== stream) el.srcObject = stream;
                }}
              />
            )}
            <p role="status">
              {
                {
                  checking: "กำลังตรวจ PIN…",
                  permission: "กรุณาอนุญาตให้ใช้กล้อง",
                  connecting: "กำลังเชื่อมต่อห้องควบคุม…",
                  sending: "กำลังส่งภาพไปห้องควบคุม · เปิดหน้านี้ค้างไว้",
                }[phase]
              }
            </p>
            <Button
              variant={phase === "sending" ? "destructive" : "outline"}
              onClick={() => stop("หยุดส่งภาพแล้ว หากต้องการส่งอีกครั้งให้สแกน QR ใหม่")}
            >
              <CircleStop />
              {phase === "sending" ? "หยุดส่งภาพ" : "ยกเลิก"}
            </Button>
          </>
        )}
      </section>
    </main>
  );
}
