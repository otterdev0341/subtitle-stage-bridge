import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { defaultMicName, useMicSender } from "@/lib/remote-mic";

const NAME_KEY = "relay-mic-name";

function useLevel(stream: MediaStream | null) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!stream || typeof AudioContext === "undefined") return;
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let frame = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
      setLevel(Math.min(1, peak / 64));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      void ctx.close();
      setLevel(0);
    };
  }, [stream]);
  return level;
}

/**
 * The microphone page for a phone or a second computer. One big button, a level meter so the
 * speaker can see the mic hears them, and the screen kept awake while sending.
 */
export function MicStation({ roomId, compact = false }: { roomId: string; compact?: boolean }) {
  const sender = useMicSender(roomId);
  const [name, setName] = useState("");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const level = useLevel(sender.stream);
  const listed = useRef(false);

  useEffect(() => {
    let saved = "";
    try {
      saved = localStorage.getItem(NAME_KEY) ?? "";
    } catch {
      saved = "";
    }
    setName(saved || defaultMicName(navigator.userAgent));
  }, []);
  // Device names are only visible after the first permission, so list them once sending starts.
  useEffect(() => {
    if (!sender.stream || listed.current || !navigator.mediaDevices?.enumerateDevices) return;
    listed.current = true;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((all) => setDevices(all.filter((d) => d.kind === "audioinput" && d.deviceId)));
  }, [sender.stream]);

  const begin = (id = deviceId) => {
    const clean = name.trim().slice(0, 40) || defaultMicName(navigator.userAgent);
    try {
      localStorage.setItem(NAME_KEY, clean);
    } catch {
      // Name not remembered on this device.
    }
    void sender.start(clean, id || undefined);
  };
  const sending =
    sender.state === "waiting" || sender.state === "live" || sender.state === "starting";

  return (
    <main className={compact ? "mic-station is-compact" : "mic-station"}>
      {!compact && (
        <header>
          <Radio size={20} aria-hidden />
          <h1>ไมค์ของห้อง</h1>
        </header>
      )}
      {!sending && (
        <label className="mic-name">
          ชื่อที่แสดงบนเครื่องแปล
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      {sending ? (
        <Button size="lg" variant="destructive" className="mic-main" onClick={sender.stop}>
          <MicOff /> หยุดส่งเสียง
        </Button>
      ) : (
        <Button size="lg" className="mic-main" onClick={() => begin()}>
          <Mic /> เริ่มส่งเสียง
        </Button>
      )}
      <p className={`mic-status is-${sender.state}`} role="status">
        {sender.state === "live"
          ? "กำลังส่งเสียงไปยังเครื่องแปล"
          : sender.state === "waiting"
            ? "เปิดไมค์แล้ว กำลังรอเครื่องแปลรับเสียง…"
            : sender.state === "starting"
              ? "กำลังเปิดไมค์…"
              : sender.state === "error"
                ? sender.error
                : compact
                  ? "ส่งเสียงไมค์เครื่องนี้ไปให้เครื่องที่แปลภาษา"
                  : "กดเริ่มแล้ววางมือถือใกล้ผู้พูด เปิดหน้านี้ค้างไว้ระหว่างนำเสนอ"}
      </p>
      {sender.stream && (
        <div className="mic-level" aria-label="ระดับเสียง">
          <span style={{ width: `${Math.round(level * 100)}%` }} />
        </div>
      )}
      {sending && devices.length > 1 && (
        <label className="mic-name">
          ไมโครโฟน
          <select
            value={deviceId}
            onChange={(e) => {
              setDeviceId(e.target.value);
              begin(e.target.value);
            }}
          >
            <option value="">ค่าเริ่มต้น</option>
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || "ไมโครโฟน"}
              </option>
            ))}
          </select>
        </label>
      )}
    </main>
  );
}
