import { useCameraDirectory } from "@/hooks/use-camera-directory";
import { CameraName, CameraTray } from "@/components/stage/CameraTray";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LiveStreamPanel } from "@/components/stage/LiveStreamPanel";

const api = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  session: vi.fn(),
  lease: vi.fn(async () => ({ signature: "signed" })),
}));
vi.mock("@/lib/use-broadcast-session", () => ({
  useBroadcastSession: (...args: unknown[]) => {
    api.session(...args);
    return { start: api.start, stop: api.stop, connected: true, error: "" };
  },
}));
vi.mock("@/lib/camera-lease.functions", () => ({ getCameraLease: api.lease }));
vi.mock("qrcode", () => ({ default: { toDataURL: async () => "data:image/png;base64,AA==" } }));
vi.mock("@/lib/realtime-room", () => ({
  workerInterval: (fn: () => void, ms: number) => {
    const timer = setInterval(fn, ms);
    return () => clearInterval(timer);
  },
}));
const props = {
  roomId: "demo",
  origin: "https://camera.test",
  occupied: (id: string) => id === "presentation",
  onProgram: () => false,
  receiving: () => true,
  toggleLive: vi.fn(),
};
const button = (name: string) => screen.getByRole("button", { name });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("keeps busy Decks unavailable and lets several phones prepare independent invites", () => {
  render(<LiveStreamPanel {...props} />);
  expect(button("Deck 1 ใช้งานอยู่")).toBeDisabled();
  fireEvent.click(button("Deck 2 ว่าง"));
  fireEvent.click(button("Deck 3 ว่าง"));
  expect(button("Deck 2 กล้องมือถือ")).toBeDisabled();
  expect(screen.getAllByText("สร้าง QR รับภาพ")).toHaveLength(2);
  expect(api.start).not.toHaveBeenCalled();
});

it("monitors the phone before playout, requires explicit publish and releases its slot on stop", async () => {
  vi.useFakeTimers();
  let receive!: (data: { data: string }) => Promise<void>;
  let output!: VideoFrameOutputCallback;
  const close = vi.fn(),
    send = vi.fn();
  vi.stubGlobal(
    "WebSocket",
    class {
      close = close;
      send = send;
      set onmessage(fn: typeof receive) {
        receive = fn;
      }
    },
  );
  vi.stubGlobal(
    "VideoDecoder",
    class {
      constructor(init: VideoDecoderInit) {
        output = init.output;
      }
      configure = vi.fn();
      close = vi.fn();
    },
  );
  const view = render(<LiveStreamPanel {...props} />);
  fireEvent.click(button("Deck 3 ว่าง"));
  expect(api.session).toHaveBeenCalledWith("demo", undefined, true);
  const canvas = view.container.querySelector("canvas")!;
  const stream = { id: "camera" };
  Object.assign(canvas, {
    captureStream: () => stream,
    getContext: () => ({ clearRect: vi.fn(), drawImage: vi.fn(), fillRect: vi.fn() }),
  });
  fireEvent.click(button("5 วิ"));
  fireEvent.click(button("สร้าง QR รับภาพ"));
  const packet = async (payload: unknown) =>
    act(async () => receive({ data: JSON.stringify(payload) }));
  await packet({ challenge: "test" });
  expect(api.lease).toHaveBeenCalledWith({
    data: { challenge: "test", roomId: "demo", delay: 5, deck: "source-c" },
  });
  expect(send).toHaveBeenCalledWith(JSON.stringify({ signature: "signed", monitor: true }));
  await packet({ type: "invite", key: "key" });
  expect(screen.getByRole("img")).toBeVisible();
  await packet({ type: "pin-check", nonce: "one", proof: "proof" });
  expect(api.lease).toHaveBeenLastCalledWith({
    data: {
      challenge: "test",
      roomId: "demo",
      delay: 5,
      deck: "source-c",
      attempt: { nonce: "one", proof: "proof" },
    },
  });
  expect(screen.getByRole("img")).toBeVisible();
  await packet({ type: "paired", nickname: "เวที A" });
  expect(screen.queryByRole("img")).toBeNull();
  const info = {
    type: "network",
    network: "wifi",
    ageMs: 25,
    kbps: 1350,
    fps: 24,
    rttMs: 60,
    jitterMs: 15,
  };
  await packet(info);
  expect(screen.getByText("Wi-Fi · สัญญาณดี")).toBeVisible();
  expect(screen.getByText("1.35 Mbps")).toBeVisible();
  act(() =>
    output({ displayWidth: 1280, displayHeight: 720, close: vi.fn() } as unknown as VideoFrame),
  );
  expect(api.start).not.toHaveBeenCalled();
  await packet({ ...info, ageMs: 2050 });
  expect(button("ส่งภาพเข้า Deck 3")).toBeDisabled();
  await packet({ ...info, network: "cellular", jitterMs: 90 });
  expect(screen.getByText("เครือข่ายมือถือ · สัญญาณไม่เสถียร")).toBeVisible();
  await act(async () => {
    fireEvent.click(button("ส่งภาพเข้า Deck 3"));
  });
  expect(api.start).toHaveBeenCalledWith("source-c", stream, "เวที A");
  expect(props.toggleLive).not.toHaveBeenCalled();
  fireEvent.click(button("ขึ้น LIVE"));
  expect(props.toggleLive).toHaveBeenCalledWith("source-c");
  act(() => vi.advanceTimersByTime(4100));
  expect(screen.getByText(/ไม่ได้รับข้อมูลสัญญาณ/)).toBeVisible();
  expect(screen.queryByText("1.35 Mbps")).toBeNull();
  fireEvent.click(button("หยุดรับภาพ"));
  expect(close).toHaveBeenCalledOnce();
  expect(api.stop).toHaveBeenCalledOnce();
  expect(button("Deck 3 ว่าง")).toBeEnabled();
  expect(vi.getTimerCount()).toBe(0);
});

it("only lists cameras, supports local aliases per room and never changes Program on hover", () => {
  const toggle = vi.fn();
  const stream = { getVideoTracks: () => [] } as unknown as MediaStream;
  function Room({ room }: { room: string }) {
    const directory = useCameraDirectory(room, [
      { role: "presentation", stream },
      { role: "source-c", stream, cameraName: "มือถือ A" },
    ]);
    return (
      <>
        <CameraName directory={directory} id="source-c" />
        <CameraTray directory={directory} manage={vi.fn()} live={() => false} toggle={toggle} />
      </>
    );
  }
  const view = render(<Room room="alpha" />);
  expect(screen.getByText("1 กล้อง")).toBeVisible();
  expect(screen.getByText("มือถือ A")).toBeVisible();
  fireEvent.change(screen.getByLabelText("ชื่อเล่นกล้อง · Deck 3"), { target: { value: "ด้านข้าง" } });
  const camera = button("ด้านข้าง · Deck 3 · ขึ้น LIVE");
  fireEvent.mouseEnter(camera);
  expect(toggle).not.toHaveBeenCalled();
  fireEvent.click(camera);
  expect(toggle).toHaveBeenCalledWith("source-c");
  view.rerender(<Room room="beta" />);
  expect(screen.getByText("มือถือ A")).toBeVisible();
  view.rerender(<Room room="alpha" />);
  expect(screen.getByText("ด้านข้าง")).toBeVisible();
  localStorage.clear();
});
