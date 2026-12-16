/**
 * Organization (Enterprise / co-working) time: the org wallet is every ledger row with
 * the org's id and no room. Allocating moves time from the org wallet into a room;
 * reclaiming moves unused room time back. Usage is always charged on the room, tagged
 * with the room's department, which is what the department report adds up.
 */

/** Thailand has no daylight saving, so a fixed offset gives the local calendar month. */
export const ORG_TZ_OFFSET_MIN = 7 * 60;

export function monthRange(now: number, monthsBack = 0, offsetMin = ORG_TZ_OFFSET_MIN) {
  const local = new Date(now + offsetMin * 60_000);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth() - monthsBack;
  const from = Date.UTC(y, m, 1) - offsetMin * 60_000;
  const to = Date.UTC(y, m + 1, 1) - offsetMin * 60_000;
  return { from, to, label: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7) };
}

export type UsageRow = {
  department_id: string | null;
  delta_seconds: number;
  kind: string;
  created_at: string;
};

/** Seconds of live usage per department (null = rooms without a department) in [from, to). */
export function usageByDepartment(rows: readonly UsageRow[], from: number, to: number) {
  const used = new Map<string | null, number>();
  for (const r of rows) {
    if (r.kind !== "usage") continue;
    const at = Date.parse(r.created_at);
    if (at < from || at >= to) continue;
    used.set(r.department_id, (used.get(r.department_id) ?? 0) - r.delta_seconds);
  }
  return used;
}

/** A department with a monthly quota may not start live translation once the month's usage reaches it. */
export function quotaReached(quotaSeconds: number | null | undefined, usedSeconds: number) {
  return quotaSeconds != null && usedSeconds >= quotaSeconds;
}

export const ORG_ROLES = ["owner", "admin", "member"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];
export const isOrgAdmin = (role: string | null | undefined) => role === "owner" || role === "admin";

/** Plain CSV for the department report; values are quoted so names with commas stay intact. */
export function toCsv(rows: readonly (readonly (string | number)[])[]): string {
  return rows
    .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\r\n");
}
