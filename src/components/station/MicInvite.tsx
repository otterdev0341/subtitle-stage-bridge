import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Copy, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { joinInviteUrl } from "@/lib/room-links";

/** QR code and link that turn a phone (or a second computer) into this room's microphone. */
export function MicInvite({ roomId, connected }: { roomId: string; connected: number }) {
  const [open, setOpen] = useState(false);
  const [qr, setQr] = useState("");
  const [url, setUrl] = useState("");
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
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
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
        <Smartphone size={14} aria-hidden /> ใช้มือถือหรือเครื่องที่สองเป็นไมค์
        {connected > 0 && <span className="mic-invite-count">{connected} เครื่อง</span>}
      </summary>
      <div className="mic-invite-body">
        {qr && <img src={qr} alt="QR code ลิงก์ไมค์ของห้อง" width={160} height={160} />}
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
            onClick={() => void copy()}
          >
            <Copy size={14} /> คัดลอกลิงก์ไมค์
          </Button>
        </div>
      </div>
    </details>
  );
}
