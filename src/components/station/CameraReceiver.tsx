import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { getCameraLease } from "@/lib/camera-lease.functions";
import { workerInterval } from "@/lib/realtime-room";
import { useBroadcastSession } from "@/lib/use-broadcast-session";
import { deckLabel, type SourceId } from "@/lib/sources";

export type CameraStatus = {
  nickname: string;
  phase: "buffering" | "preview" | "sending";
  interrupted: boolean;
} & ({ canvas: HTMLCanvasElement; video?: never } | { video: MediaStream; canvas?: never });

const delays = [0, 1, 3, 5] as const;
type Delay = (typeof delays)[number];

export function CameraReceiver({
  roomId,
  role,
  origin,
  onBack,
  dock,
  onCamera,
  children,
}: {
  children?: React.ReactNode;
  onCamera?: (role: SourceId, status: CameraStatus | null) => void;
  roomId: string;
  role: SourceId;
  origin: string;
  onBack: () => void;
  dock?: { alias: string; busy: boolean; receiving: boolean; live: boolean; toggle: () => void };
}) {
  const { start, stop, connected, error } = useBroadcastSession(roomId, undefined, !!dock);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [delay, setDelay] = useState<Delay>(3);
  const [phase, setPhase] = useState<
    "setup" | "connecting" | "waiting" | "buffering" | "preview" | "sending"
  >("setup");
  const [nickname, setNickname] = useState("");
  const [qr, setQr] = useState("");
  const [invite, setInvite] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [stats, setStats] = useState<NetworkStats | null>(null);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState("");
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);

  const interrupted = stale || (stats?.ageMs ?? 0) >= 2000 || stats?.network === "offline";
  useEffect(() => {
    if (!onCamera) return;
    if (canvas.current && (phase === "buffering" || phase === "preview" || phase === "sending"))
      onCamera(role, { phase, nickname, interrupted, canvas: canvas.current });
    else onCamera(role, null);
  }, [phase, nickname, role, onCamera, interrupted]);
  useEffect(() => () => onCamera?.(role, null), [role, onCamera]);

  function connect() {
    setMessage("");
    setCopyStatus("");
    setQr("");
    if (!window.VideoDecoder || !canvas.current?.captureStream) {
      setMessage("กรุณาใช้ Chrome ที่รองรับ WebCodecs");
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
    const context = surface.getContext("2d", { alpha: false });
    if (!context) {
      setMessage("เปิดพื้นที่แสดงภาพไม่ได้ กรุณารีเฟรชแล้วลองใหม่");
      return;
    }
    const socket = new WebSocket(url.origin.replace(/^http/, "ws") + "/v1/receive");
    socket.binaryType = "arraybuffer";
    let closed = false,
      paired = false,
      ready = false,
      renewing = false,
      needsKey = true;
    let cancelRenew = () => {};
    let lastReport = 0;
    let challenge = "";
    const cancelMonitor = workerInterval(() => {
      if (paired && !closed) setStale(Date.now() - lastReport > 3500);
    }, 1000);
    const finish = (reason: string) => {
      if (closed) return;
      closed = true;
      cancelRenew();
      cancelMonitor();
      setInvite("");
      setNickname("");
      setStats(null);
      setStale(false);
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
        if (packet.challenge || packet.type === "pin-check") {
          const authorize = async (attempt?: { nonce: string; proof: string }) => {
            const lease = await getCameraLease({
              data: { roomId, deck: role, delay, challenge, ...(attempt ? { attempt } : {}) },
            });
            if (closed) return;
            if ("error" in lease) return finish("ห้องนี้ยังไม่เปิดให้เข้าด้วย PIN กรุณาเปิดในเมนูเชิญเข้าห้องก่อน");
            socket.send(JSON.stringify({ ...lease, monitor: true }));
          };
          if (packet.type === "pin-check") {
            if (!challenge || paired) return;
            await authorize({ nonce: packet.nonce, proof: packet.proof });
            return;
          }
          challenge = packet.challenge;
          decoder.configure({ codec: "vp8", optimizeForLatency: true });
          const renew = async () => {
            if (closed || renewing) return;
            renewing = true;
            try {
              await authorize();
            } catch {
              finish("ตรวจสิทธิ์เจ้าของห้องไม่ได้ หรือห้องปิดแล้ว");
            } finally {
              renewing = false;
            }
          };
          cancelRenew = workerInterval(() => void renew(), 4000);
          await renew();
        } else if (packet.type === "invite") {
          const link = url.origin + "/camera#" + packet.key;
          const image = await QRCode.toDataURL(link, {
            margin: 2,
            width: 220,
          });
          if (!closed && !paired) {
            setQr(image);
            setInvite(link);
            setPhase("waiting");
          }
        } else if (packet.type === "paired") {
          paired = true;
          setNickname(typeof packet.nickname === "string" ? packet.nickname.slice(0, 32) : "");
          lastReport = Date.now();
          setInvite("");
          setQr("");
          setPhase("buffering");
        } else if (paired && packet.type === "network") {
          lastReport = Date.now();
          setStale(false);
          setStats(packet);
        }
      } catch {
        finish("รับภาพไม่ได้ กรุณาตรวจการตั้งค่ากล้อง");
      }
    };
  }

  const publish = async () => {
    if (phase !== "preview" || dock?.busy || !canvas.current) return;
    const current = cleanup.current;
    setPhase("sending");
    try {
      await start(role, canvas.current.captureStream(24), nickname);
    } catch {
      if (cleanup.current === current) {
        current();
        setMessage("ส่งภาพเข้า Deck ไม่สำเร็จ");
      }
    }
  };
  return (
    <section className={dock ? "control-card camera-receiver" : "sender-empty camera-receiver"}>
      <h2>
        {dock?.alias || nickname || "กล้อง Android"} · {deckLabel(role)}
      </h2>
      {children}
      {phase === "setup" && (
        <>
          <p>เลือกบัฟเฟอร์สำหรับภาพจากกล้อง · ไม่มีเสียงและไม่บันทึกไฟล์</p>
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
          <Button disabled={dock?.busy} onClick={connect}>
            สร้าง QR รับภาพ
          </Button>
        </>
      )}
      {phase === "connecting" && <p role="status">กำลังตรวจสิทธิ์…</p>}
      {phase === "waiting" && (
        <>
          <img src={qr} alt="QR เชื่อมกล้องมือถือ" width={220} height={220} />
          <p>สแกน QR ภายใน 2 นาที แล้วกรอก PIN ห้อง 6 หลักบนมือถือ · บอก PIN แยกจากลิงก์</p>
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(invite);
                setCopyStatus("คัดลอกแล้ว");
              } catch {
                setCopyStatus("คัดลอกไม่ได้ กรุณาสแกน QR");
              }
            }}
          >
            คัดลอกลิงก์กล้อง
          </Button>
          {copyStatus && <p role="status">{copyStatus}</p>}
        </>
      )}
      {phase === "buffering" && <p role="status">รอภาพจากกล้อง · บัฟเฟอร์ {delay} วินาที</p>}
      <canvas
        ref={canvas}
        width="1280"
        height="720"
        hidden={phase !== "preview" && phase !== "sending"}
      />
      {(stats || stale) && <NetworkMonitor stats={stats} stale={stale} />}
      {dock?.busy && phase !== "sending" && <p role="alert">Deck นี้กำลังใช้งาน กรุณาเลือกช่องอื่น</p>}
      {phase === "preview" && (
        <Button disabled={dock?.busy || interrupted} onClick={() => void publish()}>
          ส่งภาพเข้า {deckLabel(role)}
          {dock?.live ? " และขึ้น LIVE ทันที" : ""}
        </Button>
      )}
      {phase === "sending" && (
        <p role="status">{connected ? "กำลังส่งภาพเข้า Deck · เปิดหน้านี้ค้างไว้" : "กำลังเชื่อมต่อห้อง…"}</p>
      )}
      {phase === "sending" && dock && (
        <Button
          disabled={!connected || !dock.receiving || (!dock.live && interrupted)}
          onClick={dock.toggle}
        >
          {dock.live ? "ซ่อนจาก LIVE" : "ขึ้น LIVE"}
        </Button>
      )}
      {(message || error) && <p role="alert">{message || error}</p>}
      <Button
        variant="outline"
        onClick={() => {
          cleanup.current();
          onBack();
        }}
      >
        {phase === "setup" ? (dock ? "ยกเลิก" : "กลับไปแชร์หน้าจอ") : "หยุดรับภาพ"}
      </Button>
    </section>
  );
}

type NetworkStats = {
  network: string;
  kbps: number;
  fps: number;
  rttMs: number | null;
  jitterMs: number;
  ageMs: number | null;
};

function NetworkMonitor({ stats, stale }: { stats: NetworkStats | null; stale: boolean }) {
  const names: Record<string, string> = {
    wifi: "Wi-Fi",
    cellular: "เครือข่ายมือถือ",
    ethernet: "LAN",
    offline: "ออฟไลน์",
  };
  const interrupted = stats && (stats.network === "offline" || (stats.ageMs ?? 0) >= 2000);
  const degraded =
    stats && (stats.rttMs === null || stats.rttMs >= 300 || stats.jitterMs >= 80 || stats.fps < 12);
  const health = stale
    ? "ไม่ได้รับข้อมูลสัญญาณ"
    : interrupted
      ? "ภาพขาดช่วง"
      : !stats || stats.ageMs === null
        ? "รอภาพ"
        : degraded
          ? "สัญญาณไม่เสถียร"
          : "สัญญาณดี";
  return (
    <div className="camera-stats">
      <strong role="status" data-warning={!!(stale || interrupted || degraded)}>
        {stats ? (names[stats.network] ?? "เครือข่าย") + " · " : ""}
        {health}
      </strong>
      {stats && !stale && (
        <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 tabular-nums">
          <span>{(stats.kbps / 1000).toFixed(2)} Mbps</span>
          <span>{stats.fps} fps</span>
          <span>RTT {stats.rttMs ?? "—"} ms</span>
          <span>Jitter {stats.jitterMs} ms</span>
        </div>
      )}
      <small>มือถือ → เซิร์ฟเวอร์ · วัดก่อนบัฟเฟอร์</small>
    </div>
  );
}
