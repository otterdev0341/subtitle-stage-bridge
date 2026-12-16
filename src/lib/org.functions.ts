import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import { computeBalance } from "./time-wallet";
import { isOrgAdmin, monthRange, usageByDepartment } from "./org-wallet";
import { signToken, verifyToken } from "./signed-token";

export const ORG_ERRORS = {
  notMember: "คุณไม่ได้เป็นสมาชิกขององค์กรนี้",
  notAdmin: "เฉพาะผู้ดูแลองค์กรเท่านั้นที่ทำรายการนี้ได้",
  notEnough: "เวลาในองค์กรไม่พอ กรุณาซื้อเวลาเพิ่มก่อน",
  roomNotEnough: "ห้องนี้มีเวลาเหลือน้อยกว่าที่จะดึงคืน",
  roomNotInOrg: "ห้องนี้ไม่ได้อยู่ในองค์กรนี้",
  notRoomOwner: "เพิ่มได้เฉพาะห้องที่คุณเป็นเจ้าของ",
  badDepartment: "ไม่พบแผนกนี้ในองค์กร",
  badInvite: "ลิงก์เชิญไม่ถูกต้องหรือหมดอายุแล้ว",
  lastOwner: "องค์กรต้องมีเจ้าของอย่างน้อยหนึ่งคน",
  failed: "ทำรายการไม่สำเร็จ กรุณาลองใหม่",
} as const;

const INVITE_TTL_MS = 7 * 86_400_000;

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}
type Admin = Awaited<ReturnType<typeof admin>>;

function inviteSecret(): string {
  const secret = process.env["ORG_INVITE_SECRET"] || process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!secret) throw new Error(ORG_ERRORS.failed);
  return secret;
}

function fail(where: string, error: unknown): never {
  console.error(where, error);
  throw new Error(ORG_ERRORS.failed);
}

async function membership(db: Admin, orgId: string, userId: string) {
  const { data, error } = await db
    .from("organization_members")
    .select("role, department_id")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) fail("org membership read", error);
  if (!data) throw new Error(ORG_ERRORS.notMember);
  return data;
}

async function requireAdmin(db: Admin, orgId: string, userId: string) {
  const m = await membership(db, orgId, userId);
  if (!isOrgAdmin(m.role)) throw new Error(ORG_ERRORS.notAdmin);
  return m;
}

/** The org wallet: purchases and reclaims in, allocations and generated codes out. */
export async function orgBalance(db: Admin, orgId: string) {
  const { data, error } = await db
    .from("time_ledger")
    .select("delta_seconds, expires_at, created_at")
    .eq("org_id", orgId)
    .is("room_id", null);
  if (error) fail("org ledger read", error);
  return computeBalance(data ?? [], Date.now());
}

async function roomBalance(db: Admin, roomId: string) {
  const { data, error } = await db
    .from("time_ledger")
    .select("delta_seconds, expires_at, created_at")
    .eq("room_id", roomId);
  if (error) fail("room ledger read", error);
  return computeBalance(data ?? [], Date.now());
}

async function audit(
  db: Admin,
  entry: {
    org_id: string;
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

/** Debits the org wallet, refusing when it does not hold enough time. */
export async function spendOrgTime(
  db: Admin,
  orgId: string,
  seconds: number,
  entry: { department_id?: string | null; actor_id: string; note: string },
) {
  const balance = await orgBalance(db, orgId);
  if (balance.seconds < seconds) throw new Error(ORG_ERRORS.notEnough);
  const { error } = await db.from("time_ledger").insert({
    org_id: orgId,
    room_id: null,
    delta_seconds: -seconds,
    kind: "allocate",
    ...entry,
  });
  if (error) fail("org debit", error);
}

export const listMyOrgs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = await admin();
    const { data, error } = await db
      .from("organization_members")
      .select("role, department_id, organizations(id, name, kind)")
      .eq("user_id", context.userId);
    if (error) fail("org list", error);
    return (data ?? []).flatMap((m) => {
      const org = m.organizations as unknown as { id: string; name: string; kind: string } | null;
      return org ? [{ ...org, role: m.role, departmentId: m.department_id }] : [];
    });
  });

/** Anyone may create an organization; it starts with no time, so it cannot hand out anything until time is purchased. */
export const createOrganization = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({ name: z.string().trim().min(2).max(80), kind: z.enum(["coworking", "enterprise"]) }),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { data: org, error } = await db
      .from("organizations")
      .insert({ name: data.name, kind: data.kind })
      .select("id")
      .single();
    if (error || !org) fail("org create", error);
    const m = await db
      .from("organization_members")
      .insert({ org_id: org.id, user_id: context.userId, role: "owner" });
    if (m.error) fail("org owner insert", m.error);
    await audit(db, {
      org_id: org.id,
      actor_id: context.userId,
      action: "org.created",
      detail: { kind: data.kind },
    });
    return { id: org.id };
  });

/** Everything the organization page shows. Members see their own department and rooms; admins see all. */
export const getOrgOverview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ orgId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const db = await admin();
    const me = await membership(db, data.orgId, context.userId);
    const adminView = isOrgAdmin(me.role);
    const [org, departments, rooms, members, usage, ledger] = await Promise.all([
      db.from("organizations").select("id, name, kind").eq("id", data.orgId).single(),
      db
        .from("departments")
        .select("id, name, monthly_quota_seconds")
        .eq("org_id", data.orgId)
        .order("name"),
      db
        .from("rooms")
        .select("id, name, owner_id, department_id, is_open")
        .eq("org_id", data.orgId)
        .order("name"),
      db
        .from("organization_members")
        .select("user_id, role, department_id")
        .eq("org_id", data.orgId),
      db
        .from("time_ledger")
        .select("department_id, delta_seconds, kind, created_at")
        .eq("org_id", data.orgId)
        .eq("kind", "usage")
        .gte("created_at", new Date(monthRange(Date.now(), 1).from).toISOString()),
      adminView
        ? db
            .from("time_ledger")
            .select("id, kind, delta_seconds, room_id, department_id, note, created_at")
            .eq("org_id", data.orgId)
            .order("created_at", { ascending: false })
            .limit(50)
        : Promise.resolve({ data: [], error: null }),
    ]);
    for (const [where, r] of Object.entries({ org, departments, rooms, members, usage, ledger }))
      if (r.error) fail(`org overview ${where}`, r.error);
    const now = Date.now();
    const thisMonth = monthRange(now);
    const lastMonth = monthRange(now, 1);
    const usedNow = usageByDepartment(usage.data ?? [], thisMonth.from, thisMonth.to);
    const usedLast = usageByDepartment(usage.data ?? [], lastMonth.from, lastMonth.to);
    const visibleRooms = (rooms.data ?? []).filter(
      (r) => adminView || r.owner_id === context.userId,
    );
    const roomBalances = await Promise.all(visibleRooms.map((r) => roomBalance(db, r.id)));
    const memberCount = new Map<string | null, number>();
    for (const m of members.data ?? [])
      memberCount.set(m.department_id, (memberCount.get(m.department_id) ?? 0) + 1);
    return {
      org: org.data!,
      role: me.role,
      myDepartmentId: me.department_id,
      balance: adminView ? await orgBalance(db, data.orgId) : null,
      months: { current: thisMonth.label, previous: lastMonth.label },
      departments: [
        ...(departments.data ?? []).map((d) => ({
          id: d.id as string | null,
          name: d.name,
          quotaSeconds: d.monthly_quota_seconds,
          usedSeconds: usedNow.get(d.id) ?? 0,
          lastMonthSeconds: usedLast.get(d.id) ?? 0,
          members: memberCount.get(d.id) ?? 0,
        })),
        {
          id: null,
          name: "ไม่ระบุแผนก",
          quotaSeconds: null,
          usedSeconds: usedNow.get(null) ?? 0,
          lastMonthSeconds: usedLast.get(null) ?? 0,
          members: memberCount.get(null) ?? 0,
        },
      ],
      rooms: visibleRooms.map((r, i) => ({
        id: r.id,
        name: r.name,
        departmentId: r.department_id,
        isOpen: r.is_open,
        mine: r.owner_id === context.userId,
        seconds: roomBalances[i]!.seconds,
      })),
      memberCount: members.data?.length ?? 0,
      ledger: ledger.data ?? [],
    };
  });

export const saveDepartment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      orgId: z.string().uuid(),
      departmentId: z.string().uuid().optional(),
      name: z.string().trim().min(1).max(80),
      monthlyQuotaMinutes: z.number().int().min(1).max(1_000_000).nullable(),
    }),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    await requireAdmin(db, data.orgId, context.userId);
    const row = {
      name: data.name,
      monthly_quota_seconds:
        data.monthlyQuotaMinutes == null ? null : data.monthlyQuotaMinutes * 60,
    };
    const result = data.departmentId
      ? await db
          .from("departments")
          .update(row)
          .eq("id", data.departmentId)
          .eq("org_id", data.orgId)
          .select("id")
      : await db
          .from("departments")
          .insert({ ...row, org_id: data.orgId })
          .select("id");
    if (result.error) fail("department save", result.error);
    if (!result.data?.length) throw new Error(ORG_ERRORS.badDepartment);
    await audit(db, {
      org_id: data.orgId,
      actor_id: context.userId,
      action: data.departmentId ? "department.updated" : "department.created",
      detail: { department: result.data[0]!.id, ...row },
    });
    return { id: result.data[0]!.id };
  });

async function checkDepartment(db: Admin, orgId: string, departmentId: string | null) {
  if (!departmentId) return;
  const { data } = await db
    .from("departments")
    .select("id")
    .eq("id", departmentId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!data) throw new Error(ORG_ERRORS.badDepartment);
}

/** A member adds one of their own rooms to the organization; the room's usage is then reported under a department. */
export const assignRoomToOrg = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      orgId: z.string().uuid(),
      roomId: z.string().uuid(),
      departmentId: z.string().uuid().nullable(),
    }),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    const me = await membership(db, data.orgId, context.userId);
    await checkDepartment(db, data.orgId, data.departmentId);
    const { data: room } = await db
      .from("rooms")
      .select("id, owner_id, org_id")
      .eq("id", data.roomId)
      .maybeSingle();
    if (!room) throw new Error(ORG_ERRORS.notRoomOwner);
    const isOwner = room.owner_id === context.userId;
    // Admins may move rooms that already belong to the org between departments.
    if (!isOwner && !(isOrgAdmin(me.role) && room.org_id === data.orgId))
      throw new Error(ORG_ERRORS.notRoomOwner);
    // Members may only file rooms under their own department.
    const department = isOrgAdmin(me.role) ? data.departmentId : me.department_id;
    const { error } = await db
      .from("rooms")
      .update({ org_id: data.orgId, department_id: department })
      .eq("id", room.id);
    if (error) fail("room assign", error);
    await audit(db, {
      org_id: data.orgId,
      room_id: room.id,
      actor_id: context.userId,
      action: "room.assigned",
      detail: { department },
    });
    return { ok: true };
  });

/** Moves time from the org wallet into a room. Enterprise time does not expire unless a validity is given. */
export const allocateToRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      orgId: z.string().uuid(),
      roomId: z.string().uuid(),
      minutes: z.number().int().min(1).max(100_000),
      validDays: z.number().int().min(1).max(365).nullable(),
    }),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    await requireAdmin(db, data.orgId, context.userId);
    const { data: room } = await db
      .from("rooms")
      .select("id, org_id, department_id")
      .eq("id", data.roomId)
      .maybeSingle();
    if (!room || room.org_id !== data.orgId) throw new Error(ORG_ERRORS.roomNotInOrg);
    const seconds = data.minutes * 60;
    await spendOrgTime(db, data.orgId, seconds, {
      department_id: room.department_id,
      actor_id: context.userId,
      note: `allocate:${room.id}`,
    });
    const credit = await db.from("time_ledger").insert({
      org_id: data.orgId,
      room_id: room.id,
      department_id: room.department_id,
      delta_seconds: seconds,
      kind: "allocate",
      expires_at: data.validDays
        ? new Date(Date.now() + data.validDays * 86_400_000).toISOString()
        : null,
      actor_id: context.userId,
    });
    if (credit.error) fail("room allocate", credit.error);
    await audit(db, {
      org_id: data.orgId,
      room_id: room.id,
      actor_id: context.userId,
      action: "time.allocated",
      detail: { seconds },
    });
    return { ok: true };
  });

/** Moves unused time from a room back into the org wallet. */
export const reclaimFromRoom = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      orgId: z.string().uuid(),
      roomId: z.string().uuid(),
      minutes: z.number().int().min(1).max(100_000),
    }),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    await requireAdmin(db, data.orgId, context.userId);
    const { data: room } = await db
      .from("rooms")
      .select("id, org_id, department_id")
      .eq("id", data.roomId)
      .maybeSingle();
    if (!room || room.org_id !== data.orgId) throw new Error(ORG_ERRORS.roomNotInOrg);
    const seconds = data.minutes * 60;
    const balance = await roomBalance(db, room.id);
    if (balance.seconds < seconds) throw new Error(ORG_ERRORS.roomNotEnough);
    const rows = [
      {
        org_id: data.orgId,
        room_id: room.id,
        department_id: room.department_id,
        delta_seconds: -seconds,
        kind: "reclaim",
        actor_id: context.userId,
      },
      {
        org_id: data.orgId,
        room_id: null,
        department_id: room.department_id,
        delta_seconds: seconds,
        kind: "reclaim",
        actor_id: context.userId,
        note: `reclaim:${room.id}`,
      },
    ];
    const { error } = await db.from("time_ledger").insert(rows);
    if (error) fail("room reclaim", error);
    await audit(db, {
      org_id: data.orgId,
      room_id: room.id,
      actor_id: context.userId,
      action: "time.reclaimed",
      detail: { seconds },
    });
    return { ok: true };
  });

/** A signed invite link: whoever opens it while signed in joins the org as a member of the given department. */
export const createOrgInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      orgId: z.string().uuid(),
      departmentId: z.string().uuid().nullable(),
      role: z.enum(["admin", "member"]),
    }),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    await requireAdmin(db, data.orgId, context.userId);
    await checkDepartment(db, data.orgId, data.departmentId);
    const expiresAt = Date.now() + INVITE_TTL_MS;
    const token = await signToken(
      inviteSecret(),
      "org-invite",
      { org: data.orgId, dept: data.departmentId, role: data.role },
      expiresAt,
    );
    await audit(db, {
      org_id: data.orgId,
      actor_id: context.userId,
      action: "org.invite_created",
      detail: { role: data.role, department: data.departmentId },
    });
    return { token, expiresAt: new Date(expiresAt).toISOString() };
  });

export const acceptOrgInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ token: z.string().max(1000) }))
  .handler(async ({ data, context }) => {
    const invite = await verifyToken<{
      org: string;
      dept: string | null;
      role: "admin" | "member";
    }>(inviteSecret(), "org-invite", data.token, Date.now());
    if (!invite) throw new Error(ORG_ERRORS.badInvite);
    const db = await admin();
    const { data: existing } = await db
      .from("organization_members")
      .select("role")
      .eq("org_id", invite.org)
      .eq("user_id", context.userId)
      .maybeSingle();
    // An invite never lowers an existing role.
    if (!existing) {
      const { error } = await db.from("organization_members").insert({
        org_id: invite.org,
        user_id: context.userId,
        role: invite.role,
        department_id: invite.dept,
      });
      if (error) fail("invite accept", error);
      await audit(db, {
        org_id: invite.org,
        actor_id: context.userId,
        action: "org.member_joined",
        detail: { role: invite.role, department: invite.dept },
      });
    }
    return { orgId: invite.org };
  });

/** Members are listed without names: profiles are private, so admins see roles and departments only. */
export const listOrgMembers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ orgId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const db = await admin();
    await requireAdmin(db, data.orgId, context.userId);
    const { data: rows, error } = await db
      .from("organization_members")
      .select("user_id, role, department_id, created_at")
      .eq("org_id", data.orgId)
      .order("created_at");
    if (error) fail("member list", error);
    return (rows ?? []).map((m, i) => ({
      userId: m.user_id,
      label: m.user_id === context.userId ? "คุณ" : `สมาชิก ${i + 1}`,
      role: m.role,
      departmentId: m.department_id,
      joinedAt: m.created_at,
    }));
  });

export const updateOrgMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      orgId: z.string().uuid(),
      userId: z.string().uuid(),
      role: z.enum(["owner", "admin", "member"]).optional(),
      departmentId: z.string().uuid().nullable().optional(),
      remove: z.boolean().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    const me = await requireAdmin(db, data.orgId, context.userId);
    const target = await membership(db, data.orgId, data.userId);
    // Only owners may create or change owners.
    if ((data.role === "owner" || target.role === "owner") && me.role !== "owner")
      throw new Error(ORG_ERRORS.notAdmin);
    if (target.role === "owner" && (data.remove || (data.role && data.role !== "owner"))) {
      const { count } = await db
        .from("organization_members")
        .select("user_id", { count: "exact", head: true })
        .eq("org_id", data.orgId)
        .eq("role", "owner");
      if ((count ?? 0) <= 1) throw new Error(ORG_ERRORS.lastOwner);
    }
    if (data.departmentId !== undefined) await checkDepartment(db, data.orgId, data.departmentId);
    const query = data.remove
      ? db.from("organization_members").delete()
      : db.from("organization_members").update({
          ...(data.role ? { role: data.role } : {}),
          ...(data.departmentId !== undefined ? { department_id: data.departmentId } : {}),
        });
    const { error } = await query.eq("org_id", data.orgId).eq("user_id", data.userId);
    if (error) fail("member update", error);
    await audit(db, {
      org_id: data.orgId,
      actor_id: context.userId,
      action: data.remove ? "org.member_removed" : "org.member_updated",
      detail: {
        member: data.userId,
        role: data.role ?? null,
        department: data.departmentId ?? null,
      },
    });
    return { ok: true };
  });
