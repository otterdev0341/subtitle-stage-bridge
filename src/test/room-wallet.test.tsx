import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RoomWalletPanel } from "@/components/present/RoomWalletPanel";
import { GeminiDock } from "@/components/stage/GeminiDock";
import type { RoomWallet } from "@/lib/time-wallet.functions";

const serverFn = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  useServerFn: () => serverFn,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const wallet = (seconds: number, enforced = true): RoomWallet => ({
  seconds,
  nextExpiry: seconds > 0 ? "2026-12-08T09:00:00Z" : null,
  enforced,
  canGoLive: !enforced || seconds > 0,
  graceSeconds: 600,
});

it("shows remaining time and redeems a typed code", async () => {
  const onRedeem = vi.fn().mockResolvedValue(wallet(3600));
  render(<RoomWalletPanel wallet={wallet(5400)} error="" onRedeem={onRedeem} />);
  expect(screen.getByText("เหลือเวลาแปล 1 ชม. 30 นาที")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("โค้ดใช้งาน"), { target: { value: "abcdefghjkmn" } });
  expect((screen.getByLabelText("โค้ดใช้งาน") as HTMLInputElement).value).toBe("ABCD-EFGH-JKMN");
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /เติมเวลา/ }));
  });
  expect(onRedeem).toHaveBeenCalledWith("ABCD-EFGH-JKMN");
  expect(screen.getByText("เติมเวลาเรียบร้อย")).toBeTruthy();
});

it("shows the server's reason when a code is refused", async () => {
  const onRedeem = vi.fn().mockRejectedValue(new Error("โค้ดนี้ถูกใช้กับห้องอื่นหรือใช้ไปแล้ว"));
  render(<RoomWalletPanel wallet={wallet(0)} error="" onRedeem={onRedeem} />);
  expect(screen.getByText("เติมโค้ดใช้งานก่อนเริ่มแปล")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("โค้ดใช้งาน"), { target: { value: "ABCD-EFGH-JKMN" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /เติมเวลา/ }));
  });
  expect(screen.getByText("โค้ดนี้ถูกใช้กับห้องอื่นหรือใช้ไปแล้ว")).toBeTruthy();
});

it("explains grace time while running below zero", () => {
  render(<RoomWalletPanel wallet={wallet(-240)} error="" onRedeem={vi.fn()} />);
  expect(screen.getByText(/กำลังใช้เวลาผ่อนผัน 4 นาที จาก 10 นาที/)).toBeTruthy();
});

it("a metered room that has no time never opens the microphone", async () => {
  const getUserMedia = vi.fn();
  vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getUserMedia } });
  serverFn.mockRejectedValue(new Error("เวลาของห้องนี้หมดแล้ว กรุณาเติมโค้ดใช้งานก่อนเริ่มแปล"));
  render(
    <GeminiDock
      roomId="7d8f1f3e-2c1a-4a7e-9c55-1b2a3c4d5e6f"
      settings={{ source: "th", target: "en", glossary: "" }}
      onSettings={() => {}}
      onPublish={() => {}}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "เริ่มแปลจากไมค์เครื่องนี้" }));
  });
  expect(serverFn).toHaveBeenCalledWith({
    data: { roomId: "7d8f1f3e-2c1a-4a7e-9c55-1b2a3c4d5e6f" },
  });
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(screen.getByText("เวลาของห้องนี้หมดแล้ว กรุณาเติมโค้ดใช้งานก่อนเริ่มแปล")).toBeTruthy();
});
