import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { PresentMode } from "@/components/present/PresentMode";

vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  useServerFn: () => vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <span>บัญชี</span> }));
vi.mock("@/lib/account-sync", () => ({
  useRoomSync: () => ({
    ready: true,
    roomName: "ห้องทดสอบ",
    translation: { source: "th", target: "en", glossary: "" },
    saveTranslation: () => {},
  }),
}));

function fakePopup() {
  const doc = document.implementation.createHTMLDocument("popup");
  const listeners = new Map<string, EventListener>();
  return {
    document: doc,
    closed: false,
    focus: vi.fn(),
    close() {
      this.closed = true;
    },
    moveTo: vi.fn(),
    resizeTo: vi.fn(),
    addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
}

function fakeStream() {
  const track = { stop: vi.fn(), addEventListener: vi.fn() };
  return {
    track,
    stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream,
  };
}

beforeEach(() => {
  localStorage.clear();
  // jsdom has no media playback.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as { getScreenDetails?: unknown }).getScreenDetails;
});

it("opens the projector before awaiting the screen picker, then shows slides with captions there", async () => {
  const popup = fakePopup();
  const order: string[] = [];
  vi.spyOn(window, "open").mockImplementation(() => {
    order.push("open");
    return popup as unknown as Window;
  });
  const { stream } = fakeStream();
  const getDisplayMedia = vi.fn(async () => {
    order.push("capture");
    return stream;
  });
  vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getDisplayMedia } });
  (window as { getScreenDetails?: unknown }).getScreenDetails = async () => ({
    screens: [
      { isPrimary: true, availLeft: 0, availTop: 0, availWidth: 1440, availHeight: 900 },
      { isPrimary: false, availLeft: 1440, availTop: 0, availWidth: 1920, availHeight: 1080 },
    ],
  });

  render(<PresentMode roomId="room-1" />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /เริ่มนำเสนอ/ }));
  });

  expect(order).toEqual(["open", "capture"]);
  expect(popup.moveTo).toHaveBeenCalledWith(1440, 0);
  expect(popup.resizeTo).toHaveBeenCalledWith(1920, 1080);
  const projected = popup.document.querySelector(".present-proj.is-full");
  expect(projected?.getAttribute("data-layout")).toBe("bottom");
  expect(popup.document.querySelector("video")).not.toBeNull();
  expect(popup.document.body.textContent).toContain("คลิกเพื่อเต็มจอ");
});

it("applies layout, hold and caption controls immediately without a TAKE step", async () => {
  vi.spyOn(window, "open").mockReturnValue(fakePopup() as unknown as Window);
  const { stream } = fakeStream();
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: { getDisplayMedia: async () => stream },
  });
  render(<PresentMode roomId="room-2" />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /เริ่มนำเสนอ/ }));
  });
  const preview = () => document.querySelector(".present-proj.is-preview")!;
  fireEvent.keyDown(window, { code: "Digit2" });
  expect(preview().getAttribute("data-layout")).toBe("top");
  fireEvent.click(screen.getByRole("button", { name: /ซับข้าง/ }));
  expect(preview().getAttribute("data-layout")).toBe("side");
  fireEvent.keyDown(window, { code: "KeyB" });
  expect(preview().querySelector(".relay-hold-slide")).not.toBeNull();
  fireEvent.keyDown(window, { code: "KeyB" });
  expect(preview().querySelector("video")).not.toBeNull();
  expect(screen.queryByRole("button", { name: /TAKE/ })).toBeNull();
});

it("explains a blocked popup instead of starting a capture", async () => {
  vi.spyOn(window, "open").mockReturnValue(null);
  const getDisplayMedia = vi.fn();
  vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getDisplayMedia } });
  render(<PresentMode roomId="room-3" />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /เริ่มนำเสนอ/ }));
  });
  expect(getDisplayMedia).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toContain("ป็อปอัป");
});

it("closes the projector window when the presenter cancels the screen picker", async () => {
  const popup = fakePopup();
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: {
      getDisplayMedia: async () => {
        throw new DOMException("denied", "NotAllowedError");
      },
    },
  });
  render(<PresentMode roomId="room-4" />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /เริ่มนำเสนอ/ }));
  });
  expect(popup.closed).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("ยังไม่ได้แชร์จอ");
});
