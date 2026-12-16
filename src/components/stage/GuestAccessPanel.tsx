import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { KeyRound, ShieldCheck } from "lucide-react";
import { getGuestSettings, setRequireLogin, type GuestSettings } from "@/lib/room-guest.functions";

/**
 * Owner setting for who may open the room's links: signed-in users only (default), or
 * anyone with the session PIN. The PIN changes whenever the room is closed and reopened.
 */
export function GuestAccessPanel({ roomId }: { roomId: string }) {
  const read = useServerFn(getGuestSettings);
  const write = useServerFn(setRequireLogin);
  const [settings, setSettings] = useState<GuestSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const next = await read({ data: { roomId } });
      if (next) setSettings(next);
      setError("");
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "โหลดการตั้งค่าไม่สำเร็จ");
    }
  }, [read, roomId]);
  // The room page remounts on every new session, so the PIN shown is always current.
  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (requireLogin: boolean) => {
    setBusy(true);
    try {
      const next = await write({ data: { roomId, requireLogin } });
      if (next) setSettings(next);
      setError("");
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="guest-access">
      <label className="guest-access-toggle">
        <input
          type="checkbox"
          disabled={!settings || busy}
          checked={settings ? !settings.requireLogin : false}
          onChange={(e) => void toggle(!e.target.checked)}
        />
        ให้คนที่ไม่มีบัญชีเข้าด้วย PIN ได้
      </label>
      {settings?.requireLogin && (
        <p className="control-muted">
          <ShieldCheck size={14} aria-hidden /> ทุกลิงก์ต้องล็อกอินก่อนเปิด
        </p>
      )}
      {settings && !settings.requireLogin && (
        <p className="guest-access-pin">
          <KeyRound size={16} aria-hidden /> PIN รอบนี้{" "}
          <strong aria-label="PIN ห้อง">{settings.pin ?? "—"}</strong>
          <small className="control-muted">
            PIN จะเปลี่ยนเมื่อปิดแล้วเปิดห้องใหม่ บอก PIN แยกจากลิงก์
          </small>
        </p>
      )}
      {error && <p className="control-error">{error}</p>}
    </div>
  );
}
