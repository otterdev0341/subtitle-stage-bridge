import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: null as null | object,
  rpc: vi.fn(),
  guestAccess: vi.fn(),
  serverFn: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: mocks.session } }) },
    rpc: mocks.rpc,
  },
}));
vi.mock("@/lib/room-guest.functions", () => ({
  getGuestRoomAccess: mocks.guestAccess,
  getGuestSettings: vi.fn(),
  setRequireLogin: vi.fn(),
}));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  useServerFn: () => mocks.serverFn,
}));

import { getRoomAccess } from "@/lib/room-access";
import { storeGuestGrant } from "@/lib/room-pin";
import { GuestAccessPanel } from "@/components/stage/GuestAccessPanel";

const ROOM = "7d8f1f3e-2c1a-4a7e-9c55-1b2a3c4d5e6f";
beforeEach(() => {
  mocks.session = null;
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("a guest with a PIN grant gets room access from the server, not the account RPC", async () => {
  storeGuestGrant(ROOM, "123.abc");
  mocks.guestAccess.mockResolvedValue({ is_open: true, is_owner: false, signaling_key: "k" });
  expect(await getRoomAccess(ROOM)).toEqual({ is_open: true, is_owner: false, signaling_key: "k" });
  expect(mocks.guestAccess).toHaveBeenCalledWith({ data: { roomId: ROOM, grant: "123.abc" } });
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("a signed-in user ignores any guest grant left in the tab", async () => {
  storeGuestGrant(ROOM, "123.abc");
  mocks.session = { user: { id: "u" } };
  mocks.rpc.mockResolvedValue({
    data: [{ is_open: true, is_owner: true, signaling_key: "k" }],
    error: null,
  });
  expect((await getRoomAccess(ROOM))?.is_owner).toBe(true);
  expect(mocks.guestAccess).not.toHaveBeenCalled();
});

it("the owner turns on PIN entry and sees the session PIN", async () => {
  mocks.serverFn
    .mockResolvedValueOnce({ requireLogin: true, isOpen: true, pin: null })
    .mockResolvedValueOnce({ requireLogin: false, isOpen: true, pin: "482913" });
  await act(async () => {
    render(<GuestAccessPanel roomId={ROOM} />);
  });
  expect(screen.getByText(/ทุกลิงก์ต้องล็อกอินก่อนเปิด/)).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByLabelText("ให้คนที่ไม่มีบัญชีเข้าด้วย PIN ได้"));
  });
  expect(mocks.serverFn).toHaveBeenLastCalledWith({ data: { roomId: ROOM, requireLogin: false } });
  expect(screen.getByLabelText("PIN ห้อง").textContent).toBe("482913");
});
