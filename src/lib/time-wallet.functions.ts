import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import { monthRange, quotaReached } from "./org-wallet";
import { spendOrgTime } from "./org.functions";
import {
  GRACE_SECONDS,
  STALE_SESSION_MS,
  billableSeconds,
  canGoLive,
  computeBalance,
  generateUsageCode,
  hashUsageCode,
  isUsageCodeShape,
  mustStop,
  type Balance,
} from "./time-wallet";

export const WALLET_ERRORS = {
  notOwner: "เฉพาะเจ้าของห้องเท่านั้นที่ทำรายการนี้ได้",
  badCode: "รูปแบบโค้ดไม่ถูกต้อง โค้ดมี 12 ตัวอักษร เช่น ABCD-EFGH-JKMN",
  unknownCode: "ไม่พบโค้ดนี้ กรุณาตรวจตัวอักษรอีกครั้ง",
  usedCode: "โค้ดนี้ถูกใช้กับห้องอื่นหรือใช้ไปแล้ว",
  empty: "เวลาของห้องนี้หมดแล้ว กรุณาเติมโค้ดใช้งานก่อนเริ่มแปล",
  noSession: "การแปลของห้องนี้หยุดแล้ว กรุณากดเริ่มแปลใหม่",
  notAdmin: "เฉพาะผู้ดูแลองค์กรเท่านั้นที่สร้างโค้ดได้",
  reopenEmpty: "เวลาของห้องนี้หมดแล้ว กรุณาเติมโค้ดใช้งานก่อนเปิดห้อง",
  quota: "แผนกของห้องนี้ใช้เวลาครบโควตาเดือนนี้แล้ว กรุณาติดต่อผู้ดูแลองค์กร",
  failed: "ทำรายการไม่สำเร็จ กรุณาลองใหม่",
} as const;

export type RoomWallet = Balance & {
  /** When false the balance is shown but nothing is blocked (rollout switch). */
  enforced: boolean;
  canGoLive: boolean;
  graceSeconds: number;
};

/** Billing is enforced only after the operator sets USAGE_BILLING_ENFORCED=true, so existing rooms keep working until codes are handed out. */
export function billingEnforced(): boolean {
  return process.env["USAGE_BILLING_ENFORCED"] === "true";
}

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}
type Admin = Awaited<ReturnType<typeof admin>>;

async function ownedRoom(db: Admin, roomId: string, userId: string) {
  const { data, error } = await db
    .from("rooms")
    .select("id, owner_id, org_id, department_id")
    .eq("id", roomId)
    .maybeSingle();
  if (error) {
    console.error("wallet room lookup", error);
    throw new Error(WALLET_ERRORS.failed);
  }
  if (!data || data.owner_id !== userId) throw new Error(WALLET_ERRORS.notOwner);
  return data;
}

async function roomWallet(db: Admin, roomId: string): Promise<RoomWallet> {
  const { data, error } = await db
    .from("time_ledger")
    .select("delta_seconds, expires_at, created_at")
    .eq("room_id", roomId);
  if (error) {
    console.error("wallet ledger read", error);
    throw new Error(WALLET_ERRORS.failed);
  }
  const balance = computeBalance(data ?? [], Date.now());
  const enforced = billingEnforced();
  return {
    ...balance,
    enforced,
    canGoLive: !enforced || canGoLive(balance),
    graceSeconds: GRACE_SECONDS,
  };
}

async function audit(
  db: Admin,
  entry: {
    org_id?: string | null;
    room_id?: string | null;
    actor_id: string;
    action: string;
    detail?: Record<string, unknown>;
  },
) {
  const { error } = await db
    .from("audit_log")
    .insert({ ...entry, detail: (entry.detail ?? {}) as NonNullable<Json> });
  if (error) console.error("audit write", error);
}

export const getRoomWallet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ roomId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const db = await admin();
    await ownedRoom(db, data.roomId, context.userId);
    return roomWallet(db, data.roomId);
  });

/** Binds a usage code to the room. A code works for one room only and its time expires `valid_days` after redemption. */
export const redeemUsageCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ roomId: z.string().uuid(), code: z.string().max(40) }))
  .handler(async ({ data, context }) => {
    if (!isUsageCodeShape(data.code)) throw new Error(WALLET_ERRORS.badCode);
    const db = await admin();
    const room = await ownedRoom(db, data.roomId, context.userId);
    const hash = await hashUsageCode(data.code);
    const found = await db
      .from("usage_codes")
      .select("id, org_id, seconds, valid_days, redeemed_room_id")
      .eq("code_hash", hash)
      .maybeSingle();
    if (found.error) {
      console.error("code lookup", found.error);
      throw new Error(WALLET_ERRORS.failed);
    }
    if (!found.data) {
      await audit(db, { room_id: room.id, actor_id: context.userId, action: "code.redeem_failed" });
      throw new Error(WALLET_ERRORS.unknownCode);
    }
    if (found.data.redeemed_room_id) throw new Error(WALLET_ERRORS.usedCode);
    const now = new Date();
    const expires = new Date(now.getTime() + found.data.valid_days * 86_400_000).toISOString();
    // The null check in the update makes the claim atomic when two rooms race for one code.
    const claim = await db
      .from("usage_codes")
      .update({
        redeemed_room_id: room.id,
        redeemed_by: context.userId,
        redeemed_at: now.toISOString(),
        expires_at: expires,
      })
      .eq("id", found.data.id)
      .is("redeemed_room_id", null)
      .select("id");
    if (claim.error) {
      console.error("code claim", claim.error);
      throw new Error(WALLET_ERRORS.failed);
    }
    if (!claim.data?.length) throw new Error(WALLET_ERRORS.usedCode);
    const credit = await db.from("time_ledger").insert({
      room_id: room.id,
      org_id: found.data.org_id,
      department_id: room.department_id,
      delta_seconds: found.data.seconds,
      kind: "code_redeem",
      code_id: found.data.id,
      expires_at: expires,
      actor_id: context.userId,
    });
    if (credit.error) {
      console.error("code credit", credit.error);
      throw new Error(WALLET_ERRORS.failed);
    }
    await audit(db, {
      org_id: found.data.org_id,
      room_id: room.id,
      actor_id: context.userId,
      action: "code.redeemed",
      detail: { code_id: found.data.id, seconds: found.data.seconds },
    });
    return roomWallet(db, room.id);
  });

/** Opens a metered live session. Refused when billing is enforced and the room has no time left. */
export const startLiveSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ roomId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const db = await admin();
    const room = await ownedRoom(db, data.roomId, context.userId);
    const wallet = await roomWallet(db, data.roomId);
    if (!wallet.canGoLive) throw new Error(WALLET_ERRORS.empty);
    if (room.department_id) await checkDepartmentQuota(db, room.department_id);
    // One live session per room: a tab that reloads replaces its old session.
    await db
      .from("live_sessions")
      .update({ ended_at: new Date().toISOString() })
      .eq("room_id", data.roomId)
      .is("ended_at", null);
    const { data: session, error } = await db
      .from("live_sessions")
      .insert({ room_id: data.roomId })
      .select("id")
      .single();
    if (error || !session) {
      console.error("live session start", error);
      throw new Error(WALLET_ERRORS.failed);
    }
    await audit(db, {
      room_id: data.roomId,
      actor_id: context.userId,
      action: "live.start",
      detail: { session: session.id },
    });
    return { sessionId: session.id, wallet };
  });

/** Enterprise departments may carry a monthly quota; reaching it blocks new live sessions, not running ones. */
async function checkDepartmentQuota(db: Admin, departmentId: string) {
  const { data: dept } = await db
    .from("departments")
    .select("monthly_quota_seconds")
    .eq("id", departmentId)
    .maybeSingle();
  if (dept?.monthly_quota_seconds == null) return;
  const month = monthRange(Date.now());
  const { data: rows, error } = await db
    .from("time_ledger")
    .select("delta_seconds")
    .eq("department_id", departmentId)
    .eq("kind", "usage")
    .gte("created_at", new Date(month.from).toISOString());
  if (error) {
    console.error("department usage read", error);
    throw new Error(WALLET_ERRORS.failed);
  }
  const used = (rows ?? []).reduce((sum, r) => sum - r.delta_seconds, 0);
  if (quotaReached(dept.monthly_quota_seconds, used)) throw new Error(WALLET_ERRORS.quota);
}

async function billSession(db: Admin, sessionId: string, userId: string, end: boolean) {
  const { data: s, error } = await db
    .from("live_sessions")
    .select("id, room_id, last_heartbeat_at, seconds_used, ended_at")
    .eq("id", sessionId)
    .maybeSingle();
  if (error) {
    console.error("live session read", error);
    throw new Error(WALLET_ERRORS.failed);
  }
  if (!s) throw new Error(WALLET_ERRORS.noSession);
  const room = await ownedRoom(db, s.room_id, userId);
  if (s.ended_at) return { room, wallet: await roomWallet(db, room.id), ended: true };
  const now = Date.now();
  const used = billableSeconds(Date.parse(s.last_heartbeat_at), now);
  // Matching the previous heartbeat makes a duplicate beat a no-op instead of a double charge.
  const moved = await db
    .from("live_sessions")
    .update({
      last_heartbeat_at: new Date(now).toISOString(),
      seconds_used: s.seconds_used + used,
      ...(end ? { ended_at: new Date(now).toISOString() } : {}),
    })
    .eq("id", s.id)
    .eq("last_heartbeat_at", s.last_heartbeat_at)
    .select("id");
  if (moved.error) {
    console.error("live session beat", moved.error);
    throw new Error(WALLET_ERRORS.failed);
  }
  if (moved.data?.length && used > 0) {
    const debit = await db.from("time_ledger").insert({
      room_id: room.id,
      org_id: room.org_id,
      department_id: room.department_id,
      delta_seconds: -used,
      kind: "usage",
      actor_id: userId,
      note: s.id,
    });
    if (debit.error) console.error("usage debit", debit.error);
  }
  return { room, wallet: await roomWallet(db, room.id), ended: end };
}

/** Bills the time since the last beat. When grace runs out the session ends and the room closes, which revokes its presentation links. */
export const beatLiveSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ sessionId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { room, wallet, ended } = await billSession(db, data.sessionId, context.userId, false);
    const stop = ended || (wallet.enforced && mustStop(wallet));
    if (stop && !ended) {
      await db
        .from("live_sessions")
        .update({ ended_at: new Date().toISOString() })
        .eq("id", data.sessionId);
      await db
        .from("rooms")
        .update({ is_open: false, updated_at: new Date().toISOString() })
        .eq("id", room.id);
      await audit(db, { room_id: room.id, actor_id: context.userId, action: "live.exhausted" });
    }
    return { wallet, stop };
  });

export const endLiveSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ sessionId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { wallet } = await billSession(db, data.sessionId, context.userId, true);
    return { wallet };
  });

/** Throws unless the session is open, recent and owned by the user. Used to gate model calls while billing is enforced. */
export async function assertLiveSession(sessionId: string | undefined, userId: string) {
  if (!billingEnforced()) return;
  if (!sessionId) throw new Error(WALLET_ERRORS.noSession);
  const db = await admin();
  const { data: s } = await db
    .from("live_sessions")
    .select("room_id, last_heartbeat_at, ended_at")
    .eq("id", sessionId)
    .maybeSingle();
  if (!s || s.ended_at || Date.now() - Date.parse(s.last_heartbeat_at) > STALE_SESSION_MS)
    throw new Error(WALLET_ERRORS.noSession);
  await ownedRoom(db, s.room_id, userId);
}

/**
 * Creates usage codes for an organization, paid from the org wallet so codes can never hand out
 * more time than was purchased. The plain codes are returned once and only their hashes are stored.
 */
export const generateUsageCodes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      orgId: z.string().uuid(),
      count: z.number().int().min(1).max(50),
      minutes: z
        .number()
        .int()
        .min(10)
        .max(100 * 60),
      validDays: z.number().int().min(1).max(365),
    }),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    const member = await db
      .from("organization_members")
      .select("role")
      .eq("org_id", data.orgId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (member.error) {
      console.error("org member read", member.error);
      throw new Error(WALLET_ERRORS.failed);
    }
    if (!member.data || !["owner", "admin"].includes(member.data.role))
      throw new Error(WALLET_ERRORS.notAdmin);
    await spendOrgTime(db, data.orgId, data.count * data.minutes * 60, {
      actor_id: context.userId,
      note: `codes:${data.count}x${data.minutes}m`,
    });
    const codes = Array.from({ length: data.count }, () => generateUsageCode());
    const rows = await Promise.all(
      codes.map(async (code) => ({
        org_id: data.orgId,
        code_hash: await hashUsageCode(code),
        seconds: data.minutes * 60,
        valid_days: data.validDays,
        created_by: context.userId,
      })),
    );
    const { error } = await db.from("usage_codes").insert(rows);
    if (error) {
      console.error("code insert", error);
      // Give the time back so a failed batch costs nothing.
      await db.from("time_ledger").insert({
        org_id: data.orgId,
        room_id: null,
        delta_seconds: data.count * data.minutes * 60,
        kind: "adjust",
        actor_id: context.userId,
        note: "refund:codes_failed",
      });
      throw new Error(WALLET_ERRORS.failed);
    }
    await audit(db, {
      org_id: data.orgId,
      actor_id: context.userId,
      action: "code.generated",
      detail: { count: data.count, minutes: data.minutes, valid_days: data.validDays },
    });
    return { codes, minutes: data.minutes, validDays: data.validDays };
  });

/**
 * Opens or closes a room for its owner. While billing is enforced a room with no time left
 * cannot be reopened, so its presentation links stay off until a code is added.
 */
export const setRoomOpenChecked = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ roomId: z.string().uuid(), open: z.boolean() }))
  .handler(async ({ data, context }) => {
    const db = await admin();
    await ownedRoom(db, data.roomId, context.userId);
    if (data.open) {
      const wallet = await roomWallet(db, data.roomId);
      if (!wallet.canGoLive) throw new Error(WALLET_ERRORS.reopenEmpty);
    }
    const { error } = await db
      .from("rooms")
      .update({ is_open: data.open, updated_at: new Date().toISOString() })
      .eq("id", data.roomId);
    if (error) {
      console.error("room open update", error);
      throw new Error(WALLET_ERRORS.failed);
    }
    return { ok: true };
  });
