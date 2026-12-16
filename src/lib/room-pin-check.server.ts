import { afterFailure, deriveRoomPin, isLocked } from "./room-pin";

/** All guest and camera entries count against the same room lockout. */
export async function checkRoomPin(
  room: { id: string; signaling_key: string },
  matches: (expected: string) => boolean | Promise<boolean>,
  now: number,
): Promise<"approved" | "wrong" | "locked"> {
  const key = process.env["ROOM_PIN_SECRET"] || process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!key) throw new Error("ตรวจ PIN ไม่สำเร็จ");
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data: state, error } = await db
    .from("room_secrets")
    .select("failed_attempts, locked_until")
    .eq("room_id", room.id)
    .maybeSingle();
  if (error) throw new Error("ตรวจ PIN ไม่สำเร็จ");
  if (isLocked(state?.locked_until, now)) return "locked";
  const expected = await deriveRoomPin(key, room.id, room.signaling_key);
  if (!(await matches(expected))) {
    const next = afterFailure(state?.failed_attempts ?? 0, now);
    const { error } = await db.from("room_secrets").upsert({ room_id: room.id, ...next });
    if (error) throw new Error("ตรวจ PIN ไม่สำเร็จ");
    if (next.locked_until)
      await db
        .from("audit_log")
        .insert({ room_id: room.id, action: "room.pin_locked", detail: {} });
    return next.locked_until ? "locked" : "wrong";
  }
  if (state?.failed_attempts) {
    const { error } = await db
      .from("room_secrets")
      .update({ failed_attempts: 0, locked_until: null })
      .eq("room_id", room.id);
    if (error) throw new Error("ตรวจ PIN ไม่สำเร็จ");
  }
  return "approved";
}
