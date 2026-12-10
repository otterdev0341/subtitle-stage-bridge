import { expect, it } from "vitest";
import { isOrgAdmin, monthRange, quotaReached, toCsv, usageByDepartment } from "@/lib/org-wallet";
import { signToken, verifyToken } from "@/lib/signed-token";

it("uses the Bangkok calendar month for reports", () => {
  // 2026-11-30 18:00 UTC is already 1 December in Bangkok.
  const now = Date.parse("2026-11-30T18:00:00Z");
  const m = monthRange(now);
  expect(m.label).toBe("2026-12");
  expect(new Date(m.from).toISOString()).toBe("2026-11-30T17:00:00.000Z");
  expect(monthRange(now, 1).label).toBe("2026-11");
  expect(monthRange(Date.parse("2026-01-10T00:00:00Z"), 1).label).toBe("2025-12");
});

it("adds up live usage per department within the month only", () => {
  const rows = [
    {
      department_id: "sales",
      delta_seconds: -600,
      kind: "usage",
      created_at: "2026-12-02T03:00:00Z",
    },
    {
      department_id: "sales",
      delta_seconds: -300,
      kind: "usage",
      created_at: "2026-12-05T03:00:00Z",
    },
    {
      department_id: "sales",
      delta_seconds: 3600,
      kind: "allocate",
      created_at: "2026-12-01T03:00:00Z",
    },
    { department_id: null, delta_seconds: -120, kind: "usage", created_at: "2026-12-03T03:00:00Z" },
    { department_id: "hr", delta_seconds: -999, kind: "usage", created_at: "2026-11-20T03:00:00Z" },
  ];
  const { from, to } = monthRange(Date.parse("2026-12-10T00:00:00Z"));
  const used = usageByDepartment(rows, from, to);
  expect(used.get("sales")).toBe(900);
  expect(used.get(null)).toBe(120);
  expect(used.has("hr")).toBe(false);
});

it("blocks a department only when a quota is set and reached", () => {
  expect(quotaReached(null, 1e9)).toBe(false);
  expect(quotaReached(3600, 3599)).toBe(false);
  expect(quotaReached(3600, 3600)).toBe(true);
});

it("treats owners and admins as organization admins", () => {
  expect(isOrgAdmin("owner")).toBe(true);
  expect(isOrgAdmin("admin")).toBe(true);
  expect(isOrgAdmin("member")).toBe(false);
});

it("quotes CSV values so Thai names with commas stay intact", () => {
  expect(
    toCsv([
      ["ฝ่าย, ขาย", 5],
      ['say "hi"', 0],
    ]),
  ).toBe('"ฝ่าย, ขาย","5"\r\n"say ""hi""","0"');
});

it("signed invites cannot be forged, reused for another purpose or used after expiry", async () => {
  const token = await signToken("s", "org-invite", { org: "o1", dept: null, role: "member" }, 1000);
  expect(await verifyToken("s", "org-invite", token, 999)).toMatchObject({
    org: "o1",
    role: "member",
  });
  expect(await verifyToken("s", "org-invite", token, 1001)).toBeNull();
  expect(await verifyToken("other", "org-invite", token, 0)).toBeNull();
  expect(await verifyToken("s", "room-grant", token, 0)).toBeNull();
  const [body, sig] = token.split(".");
  const forged = btoa(JSON.stringify({ org: "o1", dept: null, role: "admin", exp: 1000 })).replace(
    /=+$/,
    "",
  );
  expect(await verifyToken("s", "org-invite", `${forged}.${sig}`, 0)).toBeNull();
  expect(body).toBeTruthy();
});
