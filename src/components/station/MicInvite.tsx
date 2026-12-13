import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, Laptop, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { companionMicEndpoint, joinInviteUrl } from "@/lib/room-links";

/** QR code and link that turn a phone, second computer, or Live Relay Tauri App into this room's microphone. */
export function MicInvite({ roomId, connected }: { roomId: string; connected: number }) {
  const [open, setOpen] = useState(false);
  const [qr, setQr] = useState("");
  const [url, setUrl] = useState("");
  const [copiedKey, setCopiedKey] = useState<"" | "mic" | "app" | "room">("");
  useEffect(() => {
    if (!open) return;
    const link = joinInviteUrl(window.location.origin, roomId, "mic");
    setUrl(link);
    let live = true;
    QRCode.toDataURL(link, { margin: 1, width: 220 }).then(
      (data) => live && setQr(data),
      () => live && setQr(""),
    );
    return () => {
      live = false;
    };
  }, [open, roomId]);
  const copyText = async (text: string, key: "mic" | "app" | "room") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(""), 1800);
    } catch {
      // The link stays on screen to copy by hand.
    }
  };
  return (
    <details
      className="mic-invite"
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary>
        <Smartphone size={14} aria-hidden /> ใช้มือถือ / เครื่องที่สอง / Live Relay App เป็นไมค์
        {connected > 0 && <span className="mic-invite-count">{connected} เครื่อง</span>}
      </summary>
      <div className="mic-invite-body">
        {qr && <img src={qr} alt="QR code ลิงก์ไมค์ของห้อง" width={160} height={160} />}
        <div className="mic-invite-sections">
          <div>
            <p>
              สแกน QR ด้วยมือถือ หรือเปิดลิงก์บนเครื่องที่สอง แล้วกด "เริ่มส่งเสียง"
              จากนั้นเลือกไมค์นั้นในช่องแหล่งเสียง
            </p>
            <p className="control-muted">ถ้าห้องไม่บังคับล็อกอิน คนเปิดต้องใส่ PIN ของรอบนี้</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!url}
              onClick={() => void copyText(url, "mic")}
            >
              {copiedKey === "mic" ? <Check size={14} /> : <Copy size={14} />}
              {copiedKey === "mic" ? "คัดลอกลิงก์ไมค์แล้ว" : "คัดลอกลิงก์ไมค์ (เว็บ/มือถือ)"}
            </Button>
          </div>
          <div className="mic-invite-app-box">
            <strong>
              <Laptop size={14} className="inline mr-1" /> เชื่อมต่อ Live Relay App (ส่งเสียงข้ามแท็บ)
            </strong>
            <p className="control-muted">
              คัดลอก Endpoint + Room ID ด้านล่างไปวางในแอป Tauri คู่กับ PIN ของห้อง (ดู PIN ได้ที่แท็บ “ลิงก์”)
            </p>
            <code className="mic-invite-code">Room ID: {roomId}</code>
            <div className="flex flex-wrap gap-2 mt-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  void copyText(companionMicEndpoint(window.location.origin), "app")
                }
              >
                {copiedKey === "app" ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === "app" ? "คัดลอก Endpoint แล้ว" : "คัดลอกลิงก์สำหรับ App"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => void copyText(roomId, "room")}
              >
                {copiedKey === "room" ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === "room" ? "คัดลอก Room ID แล้ว" : "คัดลอก Room ID"}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </details>
  );
}
