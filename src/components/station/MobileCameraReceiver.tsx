import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { CameraName } from "@/components/stage/CameraTray";
import type { CameraDirectory } from "@/hooks/use-camera-directory";
import { createMobileInvite, getGuestSettings } from "@/lib/room-guest.functions";
import { mobileCameraUrl } from "@/lib/room-links";
import { mobileCameraPeer } from "@/lib/mobile-camera";
import { workerInterval } from "@/lib/realtime-room";
import { useBroadcastSession } from "@/lib/use-broadcast-session";
import { deckLabel, type SourceId } from "@/lib/sources";

type Props = {
  roomId: string;
  deck: SourceId;
  directory: CameraDirectory | undefined;
  busy: boolean;
  live: boolean;
  receiving: boolean;
  toggle: () => void;
  onBack: () => void;
};
export function MobileCameraReceiver({
  roomId,
  deck,
  directory,
  busy,
  live,
  receiving,
  toggle,
  onBack,
}: Props) {
  const { start, stop, connected, error } = useBroadcastSession(roomId, undefined, true);
  const [phase, setPhase] = useState<"idle" | "connecting" | "waiting" | "preview" | "sending">(
    "idle",
  );
  const [invite, setInvite] = useState<{ link: string; qr: string } | null>(null);
  const [video, setVideo] = useState<MediaStream | null>(null);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [copy, setCopy] = useState("");
  const [muted, setMuted] = useState(true);
  const attempt = useRef(0);
  const dispose = useRef<() => void>(() => {});
  const report = directory?.report;
  useEffect(
    () => () => {
      attempt.current++;
      dispose.current();
      report?.(deck, null);
    },
    [deck, report],
  );
  useEffect(() => {
    if (video && (phase === "preview" || phase === "sending"))
      report?.(deck, { nickname: name, phase, interrupted: muted, video });
    else report?.(deck, null);
  }, [deck, video, name, phase, report, muted]);
  function finish(reason: string) {
    attempt.current++;
    dispose.current();
    dispose.current = () => {};
    stop();
    setInvite(null);
    setVideo(null);
    setName("");
    setPhase("idle");
    setMessage(reason);
    setMuted(true);
  }
  async function connect() {
    const current = ++attempt.current;
    const active = () => attempt.current === current;
    setPhase("connecting");
    setMessage("");
    setCopy("");
    try {
      const origin = window.location.origin;
      const res = await createMobileInvite({ data: { roomId, deck } });
      if (!active()) return;
      if ("error" in res) return finish(res.error);
      const link = mobileCameraUrl(origin, roomId, deck, res.ticket);
      const qr = await QRCode.toDataURL(link, { margin: 4, width: 264 });
      if (!active()) return;
      const close = mobileCameraPeer({
        topic: res.topic,
        onReady: () => {
          setInvite({ link, qr });
          setPhase("waiting");
        },
        onConnected: (stream, nickname) => {
          const track = stream.getVideoTracks()[0]!;
          track.onmute = () => setMuted(true);
          track.onunmute = () => setMuted(false);
          setMuted(track.muted);
          setName(nickname);
          setVideo(stream);
          setInvite(null);
          setPhase("preview");
        },
        onEnd: finish,
      });
      // The room route already unmounts us on closure or key rotation. Also
      // revoke a connected phone when the owner switches to login-only access.
      let checking = false;
      const cancel = workerInterval(async () => {
        if (checking || !active()) return;
        checking = true;
        try {
          const settings = await getGuestSettings({ data: { roomId } });
          if (active() && (!settings.isOpen || settings.requireLogin))
            finish("ห้องนี้ไม่อนุญาตให้ส่งภาพด้วย PIN แล้ว");
        } catch {
          if (active()) finish("ตรวจสิทธิ์ห้องไม่ได้ กรุณาเชื่อมต่อใหม่");
        } finally {
          checking = false;
        }
      }, 5000);
      dispose.current = () => {
        cancel();
        close();
      };
    } catch {
      if (active()) finish("สร้าง QR ไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองใหม่");
    }
  }
  async function publish() {
    if (!video || busy || muted || phase !== "preview") return;
    const current = attempt.current;
    setPhase("sending");
    try {
      await start(deck, video, directory?.aliases[deck]?.trim() || name);
    } catch {
      if (attempt.current === current) finish("ส่งภาพเข้า Deck ไม่สำเร็จ กรุณาเชื่อมต่อใหม่");
    }
  }
  return (
    <section className="control-card camera-receiver">
      <h2>
        {directory?.aliases[deck]?.trim() || name || "กล้องมือถือ"} · {deckLabel(deck)}
      </h2>
      {directory && <CameraName directory={directory} id={deck} />}
      {phase === "idle" && (
        <>
          <p>สแกนด้วย Chrome บนมือถือ แล้วกรอก PIN ห้องเพื่อส่งภาพโดยไม่เปิดไมค์</p>
          <Button disabled={busy} onClick={connect}>
            สร้าง QR รับภาพ
          </Button>
        </>
      )}
      {phase === "connecting" && <p role="status">กำลังสร้าง QR…</p>}
      {invite && (
        <>
          <img src={invite.qr} width={264} height={264} alt="QR เชื่อมกล้องมือถือ" />
          <p>สแกนภายใน 2 นาที · แจ้ง PIN ห้อง 6 หลักแยกจาก QR</p>
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(invite.link);
                setCopy("คัดลอกแล้ว");
              } catch {
                setCopy("คัดลอกไม่ได้ กรุณาสแกน QR");
              }
            }}
          >
            คัดลอกลิงก์กล้อง
          </Button>
          {copy && <p role="status">{copy}</p>}
        </>
      )}
      {video && (
        <video
          autoPlay
          muted
          playsInline
          ref={(el) => {
            if (el && el.srcObject !== video) el.srcObject = video;
          }}
        />
      )}
      {video && muted && <p role="status">รอสัญญาณภาพจากมือถือ…</p>}
      {phase !== "sending" && busy && <p role="alert">Deck นี้กำลังใช้งาน กรุณาเลือกช่องอื่น</p>}
      {phase === "preview" && (
        <Button disabled={busy || muted} onClick={publish}>
          ส่งภาพเข้า {deckLabel(deck)}
          {live ? " และขึ้น LIVE ทันที" : ""}
        </Button>
      )}
      {phase === "sending" && (
        <Button disabled={!live && (!connected || !receiving || muted)} onClick={toggle}>
          {live ? "ซ่อนจาก LIVE" : "ขึ้น LIVE"}
        </Button>
      )}
      {(message || error) && <p role="alert">{message || error}</p>}
      <Button
        variant="outline"
        onClick={() => {
          finish("");
          onBack();
        }}
      >
        {phase === "idle" ? "ยกเลิก" : "หยุดรับภาพ"}
      </Button>
    </section>
  );
}
