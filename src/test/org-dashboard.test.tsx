import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";

const fns = vi.hoisted(() => ({
  overview: vi.fn(),
  members: vi.fn(),
  generate: vi.fn(),
  allocate: vi.fn(),
}));
vi.mock("@/lib/org.functions", () => ({
  getOrgOverview: fns.overview,
  listOrgMembers: fns.members,
  allocateToRoom: fns.allocate,
  assignRoomToOrg: vi.fn(),
  createOrgInvite: vi.fn(),
  createOrganization: vi.fn(),
  reclaimFromRoom: vi.fn(),
  saveDepartment: vi.fn(),
  updateOrgMember: vi.fn(),
}));
vi.mock("@/lib/time-wallet.functions", () => ({ generateUsageCodes: fns.generate }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ order: async () => ({ data: [], error: null }) }) }),
  },
}));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { OrgDashboard } from "@/components/org/OrgDashboard";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const ORG = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Acme",
  kind: "enterprise",
  role: "owner",
  departmentId: null,
};
const overview = {
  org: { id: ORG.id, name: "Acme", kind: "enterprise" },
  role: "owner",
  myDepartmentId: null,
  balance: { seconds: 36_000, nextExpiry: null },
  months: { current: "2026-12", previous: "2026-11" },
  departments: [
    {
      id: "d1",
      name: "ฝ่ายขาย",
      quotaSeconds: 3600,
      usedSeconds: 3000,
      lastMonthSeconds: 1200,
      members: 3,
    },
    {
      id: null,
      name: "ไม่ระบุแผนก",
      quotaSeconds: null,
      usedSeconds: 60,
      lastMonthSeconds: 0,
      members: 1,
    },
  ],
  rooms: [
    {
      id: "r1",
      name: "ห้องประชุมใหญ่",
      departmentId: "d1",
      isOpen: true,
      mine: true,
      seconds: 1800,
    },
  ],
  memberCount: 4,
  ledger: [],
};

async function renderDashboard() {
  fns.overview.mockResolvedValue(overview);
  fns.members.mockResolvedValue([]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    render(
      <QueryClientProvider client={client}>
        <OrgDashboard org={ORG} />
      </QueryClientProvider>,
    );
  });
  await screen.findByText("ห้องประชุมใหญ่");
}

it("shows the org wallet, department usage against quota and room balances", async () => {
  await renderDashboard();
  expect(screen.getByText("10 ชม. 0 นาที")).toBeTruthy();
  const dept = screen.getAllByRole("row", { name: /ฝ่ายขาย/ })[0]!;
  expect(within(dept).getByText("50 นาที")).toBeTruthy();
  expect(dept.querySelector(".org-meter.is-high")).toBeTruthy();
  expect(screen.getByText("ห้องประชุมใหญ่")).toBeTruthy();
});

it("allocates minutes to a room from the org wallet", async () => {
  fns.allocate.mockResolvedValue({ ok: true });
  await renderDashboard();
  fireEvent.change(screen.getByLabelText("จำนวนนาทีสำหรับ ห้องประชุมใหญ่"), {
    target: { value: "90" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "เติม" }));
  });
  expect(fns.allocate).toHaveBeenCalledWith({
    data: { orgId: ORG.id, roomId: "r1", minutes: 90, validDays: null },
  });
});

it("shows generated codes once so the admin can copy them", async () => {
  fns.generate.mockResolvedValue({
    codes: ["ABCD-EFGH-JKMN", "PQRS-TUVW-XYZ2"],
    minutes: 60,
    validDays: 7,
  });
  await renderDashboard();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "สร้างโค้ด" }));
  });
  expect(fns.generate).toHaveBeenCalledWith({
    data: { orgId: ORG.id, count: 5, minutes: 60, validDays: 7 },
  });
  expect(screen.getByText(/ABCD-EFGH-JKMN/)).toBeTruthy();
});
