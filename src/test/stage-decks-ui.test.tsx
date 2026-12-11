import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const upload = vi.fn(async () => ({ url: "https://img.test/deck4.png" }));
vi.mock("@/lib/hold-images.functions", () => ({
  uploadHoldImage: (...a: unknown[]) => upload(...(a as [])),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <span>บัญชี</span> }));
vi.mock("@/components/present/WalletBadge", () => ({ WalletBadge: () => <span>wallet</span> }));
vi.mock("@/components/stage/GuestAccessPanel", () => ({ GuestAccessPanel: () => null }));
vi.mock("@/components/stage/GeminiDock", () => ({ GeminiDock: () => null }));
vi.mock("@/hooks/use-room-wallet", () => ({
  useRoomWallet: () => ({ wallet: null, error: "", redeem: vi.fn(), setWallet: vi.fn() }),
}));
vi.mock("@/lib/account-sync", () => ({
  useRoomSync: () => ({
    ready: true,
    roomName: "ห้องทดสอบ",
    translation: { source: "th", target: "en", glossary: "" },
    saveTranslation: () => {},
    saveState: () => {},
  }),
}));
const sendLayout = vi.fn();
vi.mock("@/lib/use-broadcast-session", () => ({
  useBroadcastSession: () => ({
    start: vi.fn(async () => {}),
    stop: vi.fn(),
    sendLayout,
    participants: [],
    connected: true,
    error: "",
  }),
}));

import { ControlRoom } from "@/components/stage/ControlRoom";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("names the page Stage, lists Deck 1–7 and parks a deck on its own standby image", async () => {
  render(<ControlRoom roomId="11111111-1111-4111-8111-111111111111" />);
  expect(screen.getByRole("heading", { name: "Stage" })).toBeTruthy();
  expect(screen.getByText("ไปโหมด Meeting")).toBeTruthy();

  fireEvent.mouseDown(screen.getByRole("tab", { name: "Decks" }));
  fireEvent.click(screen.getByRole("tab", { name: "Decks" }));
  const deckTabs = within(screen.getByRole("tablist", { name: /เลือก Deck 1 ถึง 7/ }));
  expect(deckTabs.getAllByRole("tab").map((t) => t.textContent)).toEqual([
    "Deck 1",
    "Deck 2",
    "Deck 3",
    "Deck 4",
    "Deck 5",
    "Deck 6",
    "Deck 7",
  ]);
  fireEvent.mouseDown(deckTabs.getByRole("tab", { name: "Deck 4" }));
  fireEvent.click(deckTabs.getByRole("tab", { name: "Deck 4" }));

  const input = screen.getByLabelText("เลือกภาพพักจอ");
  const file = new File([new Uint8Array([1, 2, 3])], "d.png", { type: "image/png" });
  // jsdom's File has no arrayBuffer().
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => new Uint8Array([1, 2, 3]).buffer,
  });
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
  await waitFor(() =>
    expect(upload).toHaveBeenCalledWith({
      data: expect.objectContaining({ slide: "source-d", type: "image/png" }),
    }),
  );
  await screen.findByRole("button", { name: "พักจอ Deck 4 บน LIVE" });

  fireEvent.click(screen.getByRole("button", { name: "พักจอ Deck 4 บน LIVE" }));
  const last = sendLayout.mock.calls.at(-1)![0];
  expect(last.holdImages["source-d"]).toBe("https://img.test/deck4.png");
  expect(last.deckStandby["source-d"]).toBe(true);
  expect(screen.getByRole("button", { name: "กลับไปภาพสดของ Deck 4" })).toBeTruthy();
});
