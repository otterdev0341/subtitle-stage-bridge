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
const translation = vi.fn(
  (_props: {
    onTranslationStart: () => void;
    onTranslationEnd: () => void;
    onPublish: (source: string, text: string) => void;
  }) => null,
);
vi.mock("@/components/stage/GeminiDock", () => ({
  GeminiDock: (props: Parameters<typeof translation>[0]) => translation(props),
}));
vi.mock("@/hooks/use-room-wallet", () => ({
  useRoomWallet: () => ({ wallet: null, error: "", redeem: vi.fn(), setWallet: vi.fn() }),
}));
vi.mock("@/lib/account-sync", () => ({
  transitionKey: (id: string) => "relay-transition-" + id,
  useRoomSync: () => ({
    ready: true,
    roomName: "ห้องทดสอบ",
    translation: { source: "th", target: "en", glossary: "" },
    saveTranslation: () => {},
    saveState: () => {},
    saveKvNow: async () => {},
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
import { defaultLayout } from "@/lib/stage-layout";

afterEach(() => {
  cleanup();
  translation.mockClear();
  localStorage.clear();
  sessionStorage.clear();
});

it("broadcasts the reserved subtitle area before speech and keeps it after translation ends", () => {
  const roomId = "11111111-1111-4111-8111-111111111111";
  const { container } = render(<ControlRoom roomId={roomId} />);
  const dock = () => translation.mock.calls.at(-1)![0];
  const track = () => sendLayout.mock.calls.at(-1)![0].captions;
  const strip = () => container.querySelector(".control-program .relay-stage-caption-dock");
  expect(strip()).toBeNull();
  act(() => dock().onTranslationStart());
  const reserved = strip();
  expect(reserved).not.toBeNull();
  expect(track()).toMatchObject({ reserveSpace: true, text: "" });
  act(() => dock().onPublish("สวัสดี", "Hello"));
  const sequence = track().sequence;
  expect(track()).toMatchObject({ liveTranslation: true, expiresAt: null });
  act(() => dock().onTranslationEnd());
  expect(track()).toMatchObject({
    liveTranslation: false,
    reserveSpace: true,
    sequence: sequence + 1,
  });
  expect(strip()).toBe(reserved);
  expect(JSON.parse(sessionStorage.getItem("relay-program-" + roomId)!).captions).toEqual(track());
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Translation" }));
  fireEvent.click(screen.getByRole("button", { name: /ซับเปิดอยู่/ }));
  expect(track().visible).toBe(false);
});

it("names the page Stage, lists Deck 1–7 and parks a deck on its own standby image", async () => {
  render(<ControlRoom roomId="11111111-1111-4111-8111-111111111111" />);
  expect(screen.getByRole("heading", { name: "Stage" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Translation" })).toBeVisible();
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

it("takes custom KV from LIVE on the first click, switches and clears it in the quick dock", () => {
  const items = ["Opening", "Break"].map((title, id) => ({
    id: `custom-${id}`,
    title,
    subtitle: `Subtitle ${id}`,
    pinned: true,
    variants: [],
    updatedAt: id,
    category: "hold",
    note: "",
  }));
  localStorage.setItem("relay-kv-library-dock", JSON.stringify(items));
  const { container } = render(<ControlRoom roomId="dock" />);
  fireEvent.mouseEnter(screen.getByRole("button", { name: "KV" }));
  const panel = within(screen.getByRole("region", { name: "ส่ง KV ขึ้น LIVE ด่วน" }));
  const card = (title: string) => panel.getByRole("button", { name: new RegExp(title) });
  const program = () => sendLayout.mock.calls.at(-1)![0];
  fireEvent.click(card("Opening"));
  expect(program().hold?.kvId).toBe("custom-0");
  expect(container.querySelector(".control-program")).toHaveTextContent("Subtitle 0");
  fireEvent.click(card("Break"));
  expect(program().hold?.kvId).toBe("custom-1");
  expect(container.querySelector(".control-program")).toHaveTextContent("Subtitle 1");
  fireEvent.click(panel.getByRole("button", { name: "กลับภาพสด" }));
  expect(program().hold).toBeNull();
  fireEvent.click(
    within(container.querySelector<HTMLElement>(".live-kv-card")!).getByRole("button", {
      name: /Opening/,
    }),
  );
  expect(program().hold?.kvId).toBe("custom-0");
  fireEvent.keyDown(window, { code: "KeyK", key: "k" });
  expect(program().blackout).toBe(true);
  fireEvent.click(card("Opening"));
  expect(program().blackout).toBe(false);
  expect(program().hold?.kvId).toBe("custom-0");
});

it("keeps the quick KV tray open on explicit activation and returns focus on Escape", () => {
  render(<ControlRoom roomId="quick-kv" />);
  const trigger = screen.getByRole("button", { name: "KV" });
  expect(screen.queryByRole("tab", { name: "KV" })).toBeNull();
  expect(screen.queryByRole("button", { name: "ส่ง KV" })).toBeNull();
  fireEvent.click(trigger);
  const panel = screen.getByRole("region", { name: "ส่ง KV ขึ้น LIVE ด่วน" });
  expect(panel.querySelector(".control-dock-hover-card")).toHaveFocus();
  fireEvent.mouseLeave(panel);
  fireEvent.mouseEnter(screen.getByRole("tab", { name: "Decks" }));
  expect(panel).toHaveAccessibleName("ส่ง KV ขึ้น LIVE ด่วน");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(trigger);
  fireEvent.click(
    within(screen.getByRole("region", { name: "ส่ง KV ขึ้น LIVE ด่วน" })).getByRole("button", {
      name: "จัดการ KV",
    }),
  );
  expect(screen.getByRole("region", { name: "จัดการ KV" })).toBeVisible();
});

it("keeps KV when moving diagonally across a neighbouring tab into its tray", () => {
  vi.useFakeTimers();
  try {
    render(<ControlRoom roomId="diagonal" />);
    const kv = screen.getByRole("button", { name: "KV" });
    const neighbour = screen.getByRole("tab", { name: "Transition" });
    fireEvent.mouseEnter(kv);
    fireEvent.mouseLeave(kv);
    fireEvent.mouseEnter(neighbour);
    act(() => vi.advanceTimersByTime(60));
    fireEvent.mouseLeave(neighbour);
    const tray = screen.getByRole("region", { name: "ส่ง KV ขึ้น LIVE ด่วน" });
    fireEvent.mouseEnter(tray);
    act(() => vi.advanceTimersByTime(300));
    expect(tray).toBeVisible();
    fireEvent.mouseLeave(tray);
    act(() => vi.advanceTimersByTime(300));
    expect(tray).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it("opens KV immediately when crossing from Decks and keeps it while moving through the dock", () => {
  vi.useFakeTimers();
  try {
    const { container } = render(<ControlRoom roomId="quick-crossing" />);
    const decks = screen.getByRole("tab", { name: "Decks" });
    const kv = screen.getByRole("button", { name: "KV" });
    fireEvent.mouseEnter(decks);
    fireEvent.mouseLeave(decks, { relatedTarget: kv });
    act(() => vi.advanceTimersByTime(40));
    fireEvent.mouseLeave(kv, { relatedTarget: container.querySelector(".control-dock-header") });
    act(() => vi.advanceTimersByTime(350));
    const tray = screen.getByRole("region", { name: "ส่ง KV ขึ้น LIVE ด่วน" });
    fireEvent.mouseEnter(tray);
    fireEvent.click(within(tray).getByRole("button", { name: "ส่ง กรุณารอสักครู่ ขึ้นจอ" }));
    expect(sendLayout.mock.calls.at(-1)![0].hold.kvId).toBe("builtin-wait");
  } finally {
    vi.useRealTimers();
  }
});

it("sends the replacement image instead of clearing a recovered KV with the same id", () => {
  const id = "replacement";
  const item = {
    id,
    title: "Stage",
    subtitle: "",
    pinned: true,
    category: "hold",
    variants: [{ id: "v2", url: "https://img.test/new.png", width: 1920, height: 1080 }],
    updatedAt: 1,
  };
  localStorage.setItem("relay-kv-library-replacement", JSON.stringify([item]));
  sessionStorage.setItem(
    "relay-program-replacement",
    JSON.stringify({
      ...defaultLayout(),
      hold: { id: "title", target: "stage", kvId: id, customImage: "https://img.test/old.png" },
    }),
  );
  render(<ControlRoom roomId="replacement" />);
  expect(sendLayout.mock.calls.at(-1)![0].hold?.customImage).toBe("https://img.test/old.png");
  fireEvent.mouseEnter(screen.getByRole("button", { name: "KV" }));
  const tray = within(screen.getByRole("region", { name: "ส่ง KV ขึ้น LIVE ด่วน" }));
  fireEvent.click(tray.getByRole("button", { name: /Stage/ }));
  expect(sendLayout.mock.calls.at(-1)![0].hold?.customImage).toBe("https://img.test/new.png");
  expect(tray.getByRole("button", { name: /Stage/ })).toHaveAttribute("aria-pressed", "true");
});

it("controls time from the dock without sending ticks or changing the active KV", () => {
  vi.useFakeTimers();
  try {
    const { container, unmount } = render(<ControlRoom roomId="time" />);
    const trigger = screen.getByRole("button", { name: "เวลา" });
    fireEvent.mouseEnter(trigger);
    fireEvent.click(trigger);
    const panel = within(screen.getByRole("region", { name: "ควบคุมเวลา" }));
    const click = (name: string | RegExp) => fireEvent.click(panel.getByRole("button", { name }));
    fireEvent.change(panel.getByLabelText("นาที"), { target: { value: "0" } });
    fireEvent.change(panel.getByLabelText("วินาที"), { target: { value: "60" } });
    expect(panel.getByRole("button", { name: "ตั้งเวลา" })).toBeDisabled();
    fireEvent.change(panel.getByLabelText("วินาที"), { target: { value: "12" } });
    click("เริ่ม");
    expect(sendLayout.mock.calls.at(-1)![0].timer.durationMs).toBe(12000);
    expect(container.querySelector(".control-program .stage-time")).toBeNull();
    click(/แสดงบน Program/);
    const calls = sendLayout.mock.calls.length;
    act(() => vi.advanceTimersByTime(3000));
    expect(sendLayout.mock.calls.length).toBe(calls);
    expect(container.querySelector(".control-program .stage-time")).toHaveTextContent("00:09");
    click("หยุดชั่วคราว");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(trigger).toHaveFocus();
    fireEvent.keyDown(window, { code: "Digit1", key: "1" });
    expect(sendLayout.mock.calls.at(-1)![0].hold.id).toBe("wait");
    unmount();
    render(<ControlRoom roomId="time" />);
    fireEvent.click(screen.getByRole("button", { name: "เวลา" }));
    fireEvent.click(screen.getByRole("button", { name: "นับต่อ" }));
    expect(sendLayout.mock.calls.at(-1)![0].hold.id).toBe("wait");
    expect(sendLayout.mock.calls.at(-1)![0].timer.countdown.elapsedMs).toBe(3000);
  } finally {
    vi.useRealTimers();
  }
});

it("previews fill, color and opacity locally and applies them to both clock placements", () => {
  const { container } = render(<ControlRoom roomId="colors" />);
  fireEvent.click(screen.getByRole("button", { name: "เวลา" }));
  const panel = within(screen.getByRole("region", { name: "ควบคุมเวลา" }));
  const click = (name: string | RegExp) => fireEvent.click(panel.getByRole("button", { name }));
  click("นาฬิกา");
  click(/แสดงบน Program/);
  const labelSwitch = panel.getByRole("switch", { name: "แสดงชื่อโหมด" });
  const programTime = () => container.querySelector(".control-program .stage-time");
  expect(programTime()).toHaveTextContent("นาฬิกา");
  fireEvent.click(labelSwitch);
  expect(labelSwitch).toHaveAttribute("aria-checked", "false");
  expect(programTime()).toHaveTextContent(/^\d{2}:\d{2}:\d{2}$/);
  expect(programTime()).toHaveAccessibleName("นาฬิกา");
  fireEvent.click(panel.getByText("สีและพื้นหลัง"));
  const count = sendLayout.mock.calls.length;
  fireEvent.input(panel.getByLabelText("สีพื้นหลัง"), { target: { value: "#ffffff" } });
  const hex = panel.getByLabelText("สีข้อความ HEX");
  fireEvent.change(hex, { target: { value: "0" } });
  expect(panel.getByRole("button", { name: "ใช้สีนี้" })).toBeDisabled();
  fireEvent.change(hex, { target: { value: "002211" } });
  fireEvent.change(panel.getByRole("slider", { name: "ความทึบพื้นหลัง" }), { target: { value: "50" } });
  expect(sendLayout.mock.calls).toHaveLength(count);
  click("ใช้สีนี้");
  const appearance = { background: "#ffffff", color: "#002211", opacity: 50, fill: true };
  expect(sendLayout.mock.calls.at(-1)![0].timer.appearance).toEqual(appearance);
  const overlay = container.querySelector<HTMLElement>(
    ".control-program .stage-time-corner .stage-time",
  )!;
  expect(overlay.style.color).toBe("rgb(0, 34, 17)");
  expect(overlay.style.backgroundColor).toMatch(/^rgba\(255, 255, 255, 0\.50/);
  expect(overlay.style.opacity).toBe("");
  click("แถบซับ");
  expect(container.querySelector(".control-program .stage-time-corner")).toBeNull();
  expect(programTime()).not.toHaveTextContent("นาฬิกา");
  fireEvent.click(labelSwitch);
  expect(programTime()).toHaveTextContent("นาฬิกา");
  expect(
    container.querySelector<HTMLElement>(".control-program .relay-stage-caption-dock .stage-time")!
      .style.color,
  ).toBe(overlay.style.color);
  fireEvent.click(panel.getByLabelText("เติมพื้นหลัง"));
  click("ใช้สีนี้");
  expect(sendLayout.mock.calls.at(-1)![0].timer.appearance.fill).toBe(false);
});

it("keeps Live compact and places manual actions with the relevant Deck and Translation", () => {
  const { container } = render(<ControlRoom roomId="compact" />);
  expect(container.querySelector(".control-summary")).not.toHaveTextContent("ตรงกับ Program");
  expect(screen.queryByRole("button", { name: "ปิดไมค์ Dock" })).toBeNull();
  expect(screen.getByRole("button", { name: /TAKE/ })).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "Auto-Live" })).toBeVisible();
  expect(
    container.querySelector(".control-monitor-grid")?.parentElement?.querySelector("details"),
  ).toBeNull();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Decks" }));
  const deck = within(screen.getByRole("tablist", { name: /เลือก Deck 1 ถึง 7/ }));
  fireEvent.mouseDown(deck.getByRole("tab", { name: "Deck 4" }));
  const hold = screen.getByText("พัก Deck 4 ด้วยข้อความ");
  fireEvent.click(hold);
  fireEvent.click(within(hold.parentElement!).getAllByRole("button")[0]!);
  expect(sendLayout.mock.calls.at(-1)![0].hold.target).toBe("source-d");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Translation" }));
  fireEvent.click(screen.getByText("พิมพ์ซับเองและตั้งค่าข้อความ"));
  expect(screen.getByRole("button", { name: "ส่งซับขึ้น LIVE" })).toBeVisible();
  expect(screen.getAllByRole("combobox", { name: "การเคลื่อนไหวคำแปล" })).toHaveLength(1);
});

it("tags old KV items, filters the dock and pins without changing the live picture", () => {
  const items = ["Opening", "Break", "Closing"].map((title, id) => ({
    id: "slide-" + id,
    title,
    category: "hold",
    pinned: true,
    variants: [],
    updatedAt: id,
    note: "",
    subtitle: "",
    ...(id === 1 ? { tags: ["บ่าย"] } : {}),
  }));
  localStorage.setItem("relay-kv-library-tags", JSON.stringify(items));
  const { container } = render(<ControlRoom roomId="tags" />);
  const kv = screen.getByRole("button", { name: "KV" });
  const tray = () => within(screen.getByRole("region", { name: "ส่ง KV ขึ้น LIVE ด่วน" }));
  fireEvent.click(kv);
  fireEvent.click(tray().getByRole("button", { name: "ส่ง Closing ขึ้นจอ" }));
  fireEvent.click(tray().getByRole("button", { name: "จัดการ KV" }));
  const field = screen.getByLabelText("แท็ก Opening");
  fireEvent.change(field, { target: { value: " #เช้า , บ่าย, เช้า, Keynote, keynote " } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(JSON.parse(localStorage.getItem("relay-kv-library-tags")!)[0].tags).toEqual([
    "เช้า",
    "บ่าย",
    "Keynote",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "ลบแท็ก Keynote จาก Opening" }));
  expect(JSON.parse(localStorage.getItem("relay-kv-library-tags")!)[0].tags).toEqual([
    "เช้า",
    "บ่าย",
  ]);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Live" }));
  fireEvent.click(kv);
  const before = sendLayout.mock.calls.length;
  fireEvent.click(tray().getByRole("button", { name: "เช้า" }));
  expect(tray().getByRole("button", { name: "ส่ง Opening ขึ้นจอ" })).toBeVisible();
  expect(tray().queryByRole("button", { name: "ส่ง Break ขึ้นจอ" })).toBeNull();
  expect(container.querySelectorAll(".kv-pinned-grid button")).toHaveLength(1);
  fireEvent.click(tray().getByRole("button", { name: "บ่าย" }));
  expect(tray().getByRole("button", { name: "ส่ง Break ขึ้นจอ" })).toBeVisible();
  expect(sendLayout.mock.calls).toHaveLength(before);
  fireEvent.click(tray().getByRole("button", { name: "ทุกแท็ก" }));
  expect(tray().getByRole("button", { name: "กลับภาพสดจาก Closing" })).toBeVisible();
});

it("creates tagged KV in the current group and combines tags with category filters", () => {
  const { container } = render(<ControlRoom roomId="create-tagged" />);
  fireEvent.click(
    within(container.querySelector<HTMLElement>(".live-kv-card")!).getByRole("button", {
      name: "จัดการ KV",
    }),
  );
  const add = (title: string) => {
    fireEvent.click(screen.getByRole("button", { name: "เพิ่ม KV / รูป Speaker" }));
    fireEvent.change(screen.getByLabelText(/ชื่อ KV \/ ชื่อ Speaker/), { target: { value: title } });
  };
  add("Morning");
  const input = screen.getByLabelText("แท็ก KV ใหม่");
  fireEvent.change(input, { target: { value: "เช้า,ห้อง A" } });
  fireEvent.blur(input);
  fireEvent.click(screen.getByRole("button", { name: "บันทึกรายการ KV" }));
  fireEvent.click(screen.getByRole("button", { name: "เช้า" }));
  fireEvent.click(screen.getByRole("button", { name: "ภาพพักหน้าจอ" }));
  expect(screen.queryByLabelText("ชื่อ Morning")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "รูป Speaker" }));
  expect(screen.getByLabelText("ชื่อ Morning")).toBeVisible();
  add("Keynote");
  fireEvent.click(screen.getByRole("button", { name: "บันทึกรายการ KV" }));
  const saved = JSON.parse(localStorage.getItem("relay-kv-library-create-tagged")!);
  expect(saved[0]).toMatchObject({ title: "Keynote", tags: ["เช้า"] });
  expect(saved[1]).toMatchObject({ title: "Morning", tags: ["เช้า", "ห้อง A"] });
});

it("opens the Live Stream tray on hover and with the keyboard without sending a TAKE", () => {
  render(<ControlRoom roomId="camera-test" />);
  const trigger = screen.getByRole("tab", { name: "Live Stream" });
  const calls = sendLayout.mock.calls.length;
  fireEvent.mouseEnter(trigger);
  expect(screen.getByRole("region", { name: "กล้อง Live Stream" })).toHaveTextContent(
    "ยังไม่มีกล้องเชื่อมต่อ",
  );
  expect(sendLayout).toHaveBeenCalledTimes(calls);
  fireEvent.keyDown(trigger, { key: "Escape" });
  expect(screen.queryByRole("region", { name: "กล้อง Live Stream" })).toBeNull();
  fireEvent.keyDown(trigger, { key: "ArrowUp" });
  expect(screen.getByRole("button", { name: "จัดการกล้อง" })).toHaveFocus();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(trigger).toHaveFocus();
});
