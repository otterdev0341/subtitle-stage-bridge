import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  afterFailure,
  deriveRoomPin,
  isLocked,
  normalizePin,
  sameSecret,
  signGuestGrant,
  verifyGuestGrant,
} from "./room-pin";

export const GUEST_ERRORS = {
  notOwner: "เฉพาะเจ้าของห้องเท่านั้นที่ตั้งค่านี้ได้",
  notFound: "ไม่พบห้องนี้",
  loginRequired: "ห้องนี้ต้องล็อกอินก่อนเข้า",
  closed: "ห้องนี้ปิดอยู่ กรุณารอเจ้าของห้องเปิดห้อง",
  wrongPin: "PIN ไม่ถูกต้อง",
  locked: "ใส่ PIN ผิดหลายครั้ง กรุณารอ 5 นาทีแล้วลองใหม่",
  failed: "ทำรายการไม่สำเร็จ กรุณาลองใหม่",
} as const;

/** ROOM_PIN_SECRET when set; otherwise the service key, which never leaves the server either. */
function pinSecret(): string {
  const secret = process.env["ROOM_PIN_SECRET"] || process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!secret) throw new Error(GUEST_ERRORS.failed);
  return secret;
}

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

async function readRoom(roomId: string) {
  const db = await admin();
  const { data, error } = await db
    .from("rooms")
    .select("id, owner_id, is_open, require_login, signaling_key")
    .eq("id", roomId)
    .maybeSingle();
  if (error) {
    console.error("guest room read", error);
    throw new Error(GUEST_ERRORS.failed);
  }
  return { db, room: data };
}

export type GuestSettings = { requireLogin: boolean; isOpen: boolean; pin: string | null };

async function settingsFor(room: {
  id: string;
  is_open: boolean;
  require_login: boolean;
  signaling_key: string;
}): Promise<GuestSettings> {
  const pin =
    room.is_open && !room.require_login
      ? await deriveRoomPin(pinSecret(), room.id, room.signaling_key)
      : null;
  return { requireLogin: room.require_login, isOpen: room.is_open, pin };
}

/** For the owner: whether guests need to log in, and the current session's PIN when they don't. */
export const getGuestSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ roomId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { room } = await readRoom(data.roomId);
    if (!room || room.owner_id !== context.userId) throw new Error(GUEST_ERRORS.notOwner);
    return settingsFor(room);
  });

export const setRequireLogin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ roomId: z.string().uuid(), requireLogin: z.boolean() }))
  .handler(async ({ data, context }) => {
    const { db, room } = await readRoom(data.roomId);
    if (!room || room.owner_id !== context.userId) throw new Error(GUEST_ERRORS.notOwner);
    const { error } = await db
      .from("rooms")
      .update({ require_login: data.requireLogin, updated_at: new Date().toISOString() })
      .eq("id", room.id);
    if (error) {
      console.error("require_login update", error);
      throw new Error(GUEST_ERRORS.failed);
    }
    await db.from("audit_log").insert({
      room_id: room.id,
      actor_id: context.userId,
      action: data.requireLogin ? "room.login_required" : "room.guest_pin_enabled",
      detail: {},
    });
    return settingsFor({ ...room, require_login: data.requireLogin });
  });

/**
 * Exchanges the room PIN for a guest grant that is valid only for the current open session.
 * Five wrong PINs lock the room's guest entry for five minutes.
 */
export const joinRoomWithPin = createServerFn({ method: "POST" })
  .inputValidator(z.object({ roomId: z.string().uuid(), pin: z.string().max(20) }))
  .handler(async ({ data }) => {
    const { db, room } = await readRoom(data.roomId);
    if (!room) throw new Error(GUEST_ERRORS.notFound);
    if (room.require_login) throw new Error(GUEST_ERRORS.loginRequired);
    if (!room.is_open) throw new Error(GUEST_ERRORS.closed);
    const now = Date.now();
    const { data: secret } = await db
      .from("room_secrets")
      .select("failed_attempts, locked_until")
      .eq("room_id", room.id)
      .maybeSingle();
    if (isLocked(secret?.locked_until, now)) throw new Error(GUEST_ERRORS.locked);
    const expected = await deriveRoomPin(pinSecret(), room.id, room.signaling_key);
    if (!sameSecret(normalizePin(data.pin), expected)) {
      const next = afterFailure(secret?.failed_attempts ?? 0, now);
      await db.from("room_secrets").upsert({ room_id: room.id, ...next });
      if (next.locked_until)
        await db
          .from("audit_log")
          .insert({ room_id: room.id, action: "room.pin_locked", detail: {} });
      throw new Error(next.locked_until ? GUEST_ERRORS.locked : GUEST_ERRORS.wrongPin);
    }
    if (secret?.failed_attempts)
      await db
        .from("room_secrets")
        .update({ failed_attempts: 0, locked_until: null })
        .eq("room_id", room.id);
    return { grant: await signGuestGrant(pinSecret(), room.id, room.signaling_key, now) };
  });

/** The guest equivalent of get_room_access: the signaling key only while the grant's session is still open. */
export const getGuestRoomAccess = createServerFn({ method: "POST" })
  .inputValidator(z.object({ roomId: z.string().uuid(), grant: z.string().max(200) }))
  .handler(async ({ data }) => {
    const { room } = await readRoom(data.roomId);
    if (!room) return null;
    const valid =
      room.is_open &&
      !room.require_login &&
      (await verifyGuestGrant(pinSecret(), room.id, room.signaling_key, data.grant, Date.now()));
    return {
      is_open: valid,
      is_owner: false,
      signaling_key: valid ? room.signaling_key : null,
    };
  });
