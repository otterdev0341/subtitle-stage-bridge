import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CropRect } from "@/lib/screen-crop";

const session = vi.hoisted(() => ({ start: vi.fn().mockResolvedValue(undefined), stop: vi.fn() }));
const pipelines = vi.hoisted(
  () => [] as Array<{ crop: CropRect; paused: boolean; stop: () => void }>,
);
vi.mock("@/lib/use-broadcast-session", () => ({
  useBroadcastSession: () => ({ ...session, connected: true, participants: [], error: "" }),
}));
vi.mock("@/lib/crop-pipeline", () => ({
  CropPipeline: class {
    crop: CropRect;
    paused = false;
    stream = { getVideoTracks: () => [] };
    outSize = { w: 100, h: 100 };
    stop = vi.fn();
    constructor(_: MediaStream, crop: CropRect) {
      this.crop = crop;
      pipelines.push(this);
    }
  },
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: React.PropsWithChildren) => <a>{children}</a>,
}));
import { RemoteStation } from "@/components/station/RemoteStation";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  pipelines.length = 0;
  localStorage.clear();
});
describe.each(["presentation", "translation", "source-c", "source-d", "source-e"] as const)(
  "%s sender",
  (role) => {
    it("unmount while joining stops the cropped stream and never revives sharing", async () => {
      let finish: (() => void) | undefined;
      session.start.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
      const stopTrack = vi.fn();
      const track = { getSettings: () => ({ width: 1920, height: 1080 }), addEventListener: vi.fn(), stop: stopTrack };
      const raw = { getVideoTracks: () => [track], getTracks: () => [track] };
      vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getDisplayMedia: vi.fn().mockResolvedValue(raw) } });
      const view = render(<RemoteStation roomId="pending-test" role={role} />);
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "เลือกจอที่จะแชร์" })));
      fireEvent.click(screen.getByRole("button", { name: "เริ่มส่งภาพเฉพาะส่วนนี้" }));
      const pipeline = pipelines[0];
      if (!pipeline) throw new Error("Expected cropped stream");
      view.unmount();
      await act(async () => { finish?.(); });
      expect(pipeline.stop).toHaveBeenCalled();
      expect(stopTrack).toHaveBeenCalled();
    });
    it("sends nothing before crop confirmation; cancel preserves the live crop", async () => {
      const rawStop = vi.fn();
      const track = {
        getSettings: () => ({ width: 1920, height: 1080 }),
        addEventListener: vi.fn(),
        stop: rawStop,
      };
      const raw = { getVideoTracks: () => [track], getTracks: () => [track] };
      vi.stubGlobal("navigator", {
        ...navigator,
        mediaDevices: { getDisplayMedia: vi.fn().mockResolvedValue(raw) },
      });
      render(<RemoteStation roomId="crop-test" role={role} />);
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "เลือกจอที่จะแชร์" })));
      expect(session.start).not.toHaveBeenCalled();
      expect(pipelines).toHaveLength(0);
      fireEvent.click(screen.getByRole("button", { name: "แถบคำบรรยาย" }));
      await act(async () =>
        fireEvent.click(screen.getByRole("button", { name: "เริ่มส่งภาพเฉพาะส่วนนี้" })),
      );
      expect(session.start).toHaveBeenCalledTimes(1);
      expect(pipelines[0]?.crop).toEqual({ x: 0, y: 75, w: 100, h: 25 });
      fireEvent.click(screen.getByRole("button", { name: "ปรับพื้นที่ส่ง" }));
      fireEvent.click(screen.getByRole("button", { name: "เต็มจอ" }));
      expect(pipelines[0]?.crop.h).toBe(25);
      fireEvent.click(screen.getByRole("button", { name: "ยกเลิก" }));
      expect(pipelines[0]?.crop.h).toBe(25);
      fireEvent.click(screen.getByRole("button", { name: "ปรับพื้นที่ส่ง" }));
      fireEvent.click(screen.getByRole("button", { name: "เต็มจอ" }));
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "ใช้พื้นที่นี้" })));
      expect(pipelines[0]?.crop).toEqual({ x: 0, y: 0, w: 100, h: 100 });
      expect(session.start).toHaveBeenCalledTimes(1);
      expect(pipelines).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "หยุดแชร์หน้าจอ" }));
      expect(rawStop).toHaveBeenCalled();
    });
  },
);

it("keeps a near-full crop on the canvas and never forwards the raw video track", async () => {
  const track = {
    getSettings: () => ({ width: 1920, height: 1080 }),
    addEventListener: vi.fn(),
    stop: vi.fn(),
    clone: vi.fn(),
  };
  const raw = { getVideoTracks: () => [track], getTracks: () => [track] };
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: { getDisplayMedia: vi.fn().mockResolvedValue(raw) },
  });
  const crop = { x: 0.5, y: 0, w: 99.5, h: 100 };
  localStorage.setItem(
    "botnoi-relay-crop-edge-presentation",
    JSON.stringify({ crop, shape: "free" }),
  );
  render(<RemoteStation roomId="edge" role="presentation" />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "เลือกจอที่จะแชร์" })));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "เริ่มส่งภาพเฉพาะส่วนนี้" })));
  expect(pipelines[0]?.crop).toEqual(crop);
  expect(track.clone).not.toHaveBeenCalled();
  expect(session.start).toHaveBeenCalledTimes(1);
  expect(session.start.mock.calls[0]?.[1]).not.toBe(raw);
});
