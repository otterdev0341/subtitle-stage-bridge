import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { WalletBadge } from "@/components/present/WalletBadge";
import type { RoomWallet } from "@/lib/time-wallet.functions";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
afterEach(cleanup);

const wallet = (seconds: number): RoomWallet => ({
  seconds,
  nextExpiry: null,
  enforced: true,
  canGoLive: seconds > 0,
  graceSeconds: 600,
});

it("shows remaining minutes in the top bar and warns when time is low", () => {
  const { rerender } = render(<WalletBadge wallet={wallet(5400)} error="" onRedeem={vi.fn()} />);
  expect(screen.getByRole("status", { name: "เวลาแปลคงเหลือ" }).textContent).toBe(
    "เหลือ 1 ชม. 30 นาที",
  );
  rerender(<WalletBadge wallet={wallet(300)} error="" onRedeem={vi.fn()} />);
  expect(screen.getByRole("status", { name: "เวลาแปลคงเหลือ" }).className).toContain("is-low");
  rerender(<WalletBadge wallet={wallet(-120)} error="" onRedeem={vi.fn()} />);
  expect(screen.getByRole("status", { name: "เวลาแปลคงเหลือ" }).textContent).toBe("ผ่อนผัน 2 นาที");
});

it("the credit icon opens the top-up window with the usage code field", async () => {
  const onRedeem = vi.fn().mockResolvedValue(wallet(3600));
  render(<WalletBadge wallet={wallet(0)} error="" onRedeem={onRedeem} />);
  fireEvent.click(screen.getByRole("button", { name: "เติมเวลา" }));
  const dialog = screen.getByRole("dialog", { name: "เติมเวลาแปลของห้องนี้" });
  fireEvent.change(within(dialog).getByLabelText("โค้ดใช้งาน"), {
    target: { value: "abcdefghjkmn" },
  });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: /เติมเวลา/ }));
  });
  expect(onRedeem).toHaveBeenCalledWith("ABCD-EFGH-JKMN");
});
