import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { getCameraLease } from "@/lib/camera-lease.functions";
import { workerInterval } from "@/lib/realtime-room";
import { useBroadcastSession } from "@/lib/use-broadcast-session";
import { deckLabel, type SourceId } from "@/lib/sources";

const delays = [0, 1, 3, 5] as const;
type Delay = (typeof delays)[number];

export function CameraReceiver({
  roomId,
  role,
  origin,
  onBack,
}: {
  roomId: string;
  role: SourceId;
  origin: string;
  onBack: () => void;
}) {
  const { start, stop, connected, error } = useBroadcastSession(roomId);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [delay, setDelay] = useState<Delay>(3);
  const [phase, setPhase] = useState<
    "setup" | "connecting" | "waiting" | "buffering" | "preview" | "sending"
  >("setup");
  const [qr, setQr] = useState("");
  const [message, setMessage] = useState("");
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);

  function connect() {
    setMessage("");
    setQr("");
    if (!window.VideoDecoder || !canvas.current?.captureStream) {
      setMessage("กรุณาเปิดหน้า Deck ใน Chrome ที่รองรับ WebCodecs");
      return;
    }
    let url: URL;
    try {
      url = new URL(origin);
      if (
        url.protocol !== "https:" &&
        !(url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname))
      )
        throw new Error();
      if (url.username || url.password || url.pathname !== "/" || url.search || url.hash)
        throw new Error();
    } catch {
      setMessage("ที่อยู่เซิร์ฟเวอร์กล้องไม่ถูกต้อง");
      return;
    }
    const surface = canvas.current;
    const context = surface.getContext("2d", { alpha: false })!;
    const socket = new WebSocket(url.origin.replace(/^http/, "ws") + "/v1/receive");
    socket.binaryType = "arraybuffer";
    let closed = false,
      paired = false,
      ready = false,
      renewing = false,
      needsKey = true;
    let cancelRenew = () => {};
    const finish = (reason: string) => {
      if (closed) return;
      closed = true;
      cancelRenew();
      socket.close();
      if (decoder.state !== "closed") decoder.close();
      stop();
      context.clearRect(0, 0, surface.width, surface.height);
      setQr("");
      setMessage(reason);
      setPhase("setup");
    };
    const decoder = new VideoDecoder({
      output(frame) {
        try {
          if (closed) return;
          const scale = Math.min(
            surface.width / frame.displayWidth,
            surface.height / frame.displayHeight,
          );
          const w = frame.displayWidth * scale,
            h = frame.displayHeight * scale;
          context.fillRect(0, 0, surface.width, surface.height);
          context.drawImage(frame, (surface.width - w) / 2, (surface.height - h) / 2, w, h);
          if (!ready) {
            ready = true;
            setPhase("preview");
          }
        } finally {
          frame.close();
        }
      },
      error: () => finish("ถอดรหัสวิดีโอไม่ได้ กรุณาเชื่อมต่อใหม่"),
    });
    cleanup.current = () => finish("");
    setPhase("connecting");
    socket.onclose = (event) =>
      finish(
        event.code === 1013 ? "Deck นี้มีผู้รับภาพอยู่แล้ว หรือเซิร์ฟเวอร์เต็ม" : "การเชื่อมต่อสิ้นสุด กรุณาสร้าง QR ใหม่",
      );
    socket.onerror = () => finish("เชื่อมต่อเซิร์ฟเวอร์กล้องไม่ได้");
    socket.onmessage = async (event) => {
      if (closed) return;
      try {
        if (event.data instanceof ArrayBuffer) {
          const data = new Uint8Array(event.data);
          const key = (data[4]! & 1) === 0;
          if (decoder.decodeQueueSize > 5) {
            needsKey = true;
            return;
          }
          if (needsKey && !key) return;
          needsKey = false;
          decoder.decode(
            new EncodedVideoChunk({
              type: key ? "key" : "delta",
              timestamp: new DataView(data.buffer).getUint32(0) * 1000,
              data: data.subarray(4),
            }),
          );
          return;
        }
        const packet = JSON.parse(event.data);
        if (packet.challenge) {
          decoder.configure({ codec: "vp8", optimizeForLatency: true });
          const renew = async () => {
            if (closed || renewing) return;
            renewing = true;
            try {
              const lease = await getCameraLease({
                data: { roomId, deck: role, delay, challenge: packet.challenge },
              });
              if (!closed) socket.send(JSON.stringify(lease));
            } catch {
              finish("ตรวจสิทธิ์เจ้าของห้องไม่ได้ หรือห้องปิดแล้ว");
            } finally {
              renewing = false;
            }
          };
          cancelRenew = workerInterval(() => void renew(), 4000);
          await renew();
        } else if (packet.type === "invite") {
          const image = await QRCode.toDataURL(url.origin + "/camera#" + packet.key, {
            margin: 2,
            width: 220,
          });
          if (!closed && !paired) {
            setQr(image);
            setPhase("waiting");
          }
        } else if (packet.type === "paired") {
          paired = true;
          setQr("");
          setPhase("buffering");
        }
      } catch {
        finish("รับภาพไม่ได้ กรุณาตรวจการตั้งค่ากล้อง");
      }
    };
  }

  const publish = async () => {
    if (phase !== "preview" || !canvas.current) return;
    const current = cleanup.current;
    setPhase("sending");
    try {
      await start(role, canvas.current.captureStream(24));
    } catch {
      if (cleanup.current === current) {
        current();
        setMessage("ส่งภาพเข้า Deck ไม่สำเร็จ");
      }
    }
  };
  return (
    <section className="sender-empty camera-receiver">
      <h2>กล้อง Android · {deckLabel(role)}</h2>
      {phase === "setup" && (
        <>
          <p>ใช้เฉพาะกล้องมือถือ ภาพพักในหน่วยความจำชั่วคราวโดยไม่บันทึกไฟล์</p>
          <div role="group" aria-label="เลือกบัฟเฟอร์">
            {delays.map((seconds) => (
              <Button
                key={seconds}
                variant={delay === seconds ? "default" : "outline"}
                aria-pressed={delay === seconds}
                onClick={() => setDelay(seconds)}
              >
                {seconds} วิ
              </Button>
            ))}
          </div>
          <Button onClick={connect}>สร้าง QR รับภาพ</Button>
        </>
      )}
      {phase === "connecting" && <p role="status">กำลังตรวจสิทธิ์…</p>}
      {phase === "waiting" && (
        <>
          <img src={qr} alt="QR เชื่อมกล้องมือถือ" width={220} height={220} />
          <p>สแกนด้วย Chrome บน Android ภายใน 2 นาที · ใช้ได้ครั้งเดียว</p>
        </>
      )}
      {phase === "buffering" && <p role="status">รอภาพจากกล้อง · บัฟเฟอร์ {delay} วินาที</p>}
      <canvas
        ref={canvas}
        width="1280"
        height="720"
        hidden={phase !== "preview" && phase !== "sending"}
      />
      {phase === "preview" && (
        <Button onClick={() => void publish()}>ส่งภาพเข้า {deckLabel(role)}</Button>
      )}
      {phase === "sending" && (
        <p role="status">{connected ? "กำลังส่งภาพเข้า Deck · เปิดหน้านี้ค้างไว้" : "กำลังเชื่อมต่อห้อง…"}</p>
      )}
      {(message || error) && <p role="alert">{message || error}</p>}
      <Button
        variant="outline"
        onClick={() => {
          cleanup.current();
          onBack();
        }}
      >
        {phase === "setup" ? "กลับไปแชร์หน้าจอ" : "หยุดรับภาพ"}
      </Button>
    </section>
  );
}
