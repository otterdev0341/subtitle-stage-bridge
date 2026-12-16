import { useState, type FormEvent } from "react";
import { Clock, TicketCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDuration, formatUsageCode } from "@/lib/time-wallet";
import type { RoomWallet } from "@/lib/time-wallet.functions";

const LOW_SECONDS = 10 * 60;

function expiryText(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("th-TH", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Remaining translation time for the room, with a field to add a usage code. */
export function RoomWalletPanel({
  wallet,
  error,
  onRedeem,
}: {
  wallet: RoomWallet | null;
  error: string;
  onRedeem: (code: string) => Promise<unknown>;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await onRedeem(code);
      setCode("");
      setNotice({ ok: true, text: "เติมเวลาเรียบร้อย" });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error && err.message ? err.message : "เติมโค้ดไม่สำเร็จ",
      });
    } finally {
      setBusy(false);
    }
  };

  const seconds = wallet?.seconds ?? 0;
  const state = !wallet ? "loading" : seconds <= 0 ? "empty" : seconds < LOW_SECONDS ? "low" : "ok";

  return (
    <section className={`present-wallet is-${state}`} aria-label="เวลาแปลของห้อง">
      <div className="present-wallet-balance">
        <Clock size={18} aria-hidden />
        <div>
          <strong>
            {wallet
              ? `เหลือเวลาแปล ${formatDuration(Math.max(0, seconds))}`
              : "กำลังโหลดเวลาของห้อง…"}
          </strong>
          {wallet?.nextExpiry && seconds > 0 && (
            <small>โค้ดชุดแรกหมดอายุ {expiryText(wallet.nextExpiry)}</small>
          )}
          {wallet && seconds < 0 && (
            <small>
              กำลังใช้เวลาผ่อนผัน {formatDuration(-seconds)} จาก{" "}
              {formatDuration(wallet.graceSeconds)} ส่วนที่เกินจะหักจากโค้ดถัดไป
            </small>
          )}
          {wallet && seconds === 0 && wallet.enforced && <small>เติมโค้ดใช้งานก่อนเริ่มแปล</small>}
          {wallet && !wallet.enforced && <small>ช่วงทดลอง: ยังไม่หักเวลา ใช้งานได้ตามปกติ</small>}
        </div>
      </div>
      <form className="present-wallet-redeem" onSubmit={(e) => void submit(e)}>
        <label htmlFor="usage-code">โค้ดใช้งาน</label>
        <input
          id="usage-code"
          value={code}
          onChange={(e) => setCode(formatUsageCode(e.target.value).slice(0, 14))}
          placeholder="XXXX-XXXX-XXXX"
          autoComplete="off"
          spellCheck={false}
          inputMode="text"
        />
        <Button type="submit" variant="outline" disabled={busy || !code.trim()}>
          <TicketCheck size={16} /> {busy ? "กำลังเติม…" : "เติมเวลา"}
        </Button>
      </form>
      {(notice || error) && (
        <p className={notice?.ok ? "present-wallet-ok" : "control-error"} role="status">
          {notice?.text ?? error}
        </p>
      )}
    </section>
  );
}
