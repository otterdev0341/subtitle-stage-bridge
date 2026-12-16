import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MobileCamera } from "@/components/station/MobileCamera";
import { LiveStreamPanel } from "@/components/stage/LiveStreamPanel";
import { mobileCameraUrl, parseRoomView } from "@/lib/room-links";
import { cameraInvitation, verifyCameraInvitation } from "@/lib/room-pin";
import { SOURCES } from "@/lib/sources";
const api = vi.hoisted(() => ({
  join: vi.fn(),
  invite: vi.fn(),
  peer: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  qr: vi.fn(async (_link: string) => "data:image/png;base64,AA=="),
}));
vi.mock("@/lib/room-guest.functions", () => ({
  joinMobileCamera: api.join,
  createMobileInvite: api.invite,
  getGuestSettings: async () => ({ isOpen: true, requireLogin: false }),
}));
vi.mock("@/lib/mobile-camera", () => ({ mobileCameraPeer: api.peer }));
vi.mock("@/lib/use-broadcast-session", () => ({
  useBroadcastSession: () => ({ start: api.start, stop: api.stop, connected: true }),
}));
vi.mock("qrcode", () => ({ default: { toDataURL: api.qr } }));
vi.mock("@/lib/realtime-room", () => ({ workerInterval: () => () => {} }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const room = { id: "demo", signaling_key: "private-session" };
const props = { roomId: room.id, deck: "source-c" as const, ticket: "signed" };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
it("binds each QR to the Deck and open session and keeps signaling credentials off the URL", async () => {
  const now = Date.now();
  for (const { id } of SOURCES) {
    const { ticket, topic } = await cameraInvitation("key", room, id);
    const url = new URL(mobileCameraUrl("https://example.org/room", room.id, id, ticket));
    expect(url.pathname).toBe("/join/demo");
    expect(parseRoomView(Object.fromEntries(url.searchParams))).toBe(id);
    expect(url.searchParams.get("camera")).toBe(ticket);
    expect(url.href).not.toContain(topic);
    expect(url.href).not.toContain(room.signaling_key);
    expect(await verifyCameraInvitation("key", room, id, ticket, now)).toBe(topic);
    expect(await verifyCameraInvitation("key", room, id, ticket, Date.now() + 120001)).toBeNull();
    expect(await verifyCameraInvitation("key", room, "other", ticket, now)).toBeNull();
    expect(
      await verifyCameraInvitation("key", { ...room, signaling_key: "new" }, id, ticket, now),
    ).toBeNull();
  }
});
it("requires the PIN before requesting a silent camera and releases media on late permission", async () => {
  let resolve!: (stream: unknown) => void;
  const getUserMedia = vi.fn(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("RTCPeerConnection", class {});
  api.join.mockResolvedValueOnce({ error: "PIN ไม่ถูกต้อง" }).mockResolvedValue({ topic: "test" });
  render(<MobileCamera {...props} />);
  const submit = (value: string) => {
    fireEvent.change(screen.getByLabelText("PIN ห้อง"), { target: { value } });
    click("เริ่มส่งภาพ");
  };
  submit("123456");
  expect(await screen.findByRole("alert")).toHaveTextContent("PIN ไม่ถูกต้อง");
  expect(getUserMedia).not.toHaveBeenCalled();
  submit("012345");
  await waitFor(() =>
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ audio: false, video: expect.any(Object) }),
    ),
  );
  expect(api.join).toHaveBeenLastCalledWith({ data: { ...props, pin: "012345" } });
  click("ยกเลิก");
  const stop = vi.fn();
  await act(async () => resolve({ getTracks: () => [{ stop }] }));
  expect(stop).toHaveBeenCalledOnce();
  expect(api.peer).not.toHaveBeenCalled();
});
it("previews without a relay URL, waits for explicit Deck and LIVE actions, and disconnects on stop", async () => {
  const close = vi.fn(),
    toggle = vi.fn();
  api.invite.mockResolvedValue({ ticket: "signed", topic: "secret-topic" });
  api.peer.mockImplementation(({ onReady }) => {
    onReady();
    return close;
  });
  render(
    <LiveStreamPanel
      roomId="demo"
      onProgram={() => false}
      occupied={() => false}
      receiving={() => true}
      toggleLive={toggle}
    />,
  );
  click("Deck 3 ว่าง");
  click("สร้าง QR รับภาพ");
  await screen.findByRole("img");
  expect(api.qr).toHaveBeenCalledWith(
    expect.stringContaining("/join/demo?view=source&slot=C&camera=signed"),
    expect.anything(),
  );
  const stream = { getVideoTracks: () => [{ muted: false }] };
  act(() => api.peer.mock.calls[0]![0].onConnected(stream, "หน้าเวที"));
  expect(screen.queryByRole("img")).toBeNull();
  expect(api.start).not.toHaveBeenCalled();
  click("ส่งภาพเข้า Deck 3");
  expect(api.start).toHaveBeenCalledWith("source-c", stream, "หน้าเวที");
  expect(toggle).not.toHaveBeenCalled();
  click("ขึ้น LIVE");
  expect(toggle).toHaveBeenCalledWith("source-c");
  click("หยุดรับภาพ");
  expect(close).toHaveBeenCalledOnce();
});
