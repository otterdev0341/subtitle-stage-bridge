import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const stopTrack = vi.fn();
  const track = { kind: "audio", stop: stopTrack, addEventListener: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  return { stopTrack, stream, serverFn: vi.fn() };
});
vi.mock("@/lib/remote-mic", async (original) => ({
  ...(await original<typeof import("@/lib/remote-mic")>()),
  useMicListener: () => ({
    mics: [
      { id: "phone-1", name: "iPhone ผู้พูด", kind: "mobile", stream: mocks.stream, seenAt: 0 },
      { id: "phone-2", name: "มือถือ Android", kind: "mobile", stream: null, seenAt: 0 },
    ],
    error: "",
  }),
}));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  useServerFn: () => mocks.serverFn,
}));

import { GeminiDock } from "@/components/stage/GeminiDock";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("translates from a phone's microphone without opening this computer's mic or stopping the phone stream", async () => {
  const getUserMedia = vi.fn();
  vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getUserMedia } });
  mocks.serverFn.mockResolvedValue({
    sessionId: "s1",
    wallet: {
      seconds: 3600,
      nextExpiry: null,
      enforced: false,
      canGoLive: true,
      graceSeconds: 600,
    },
  });
  render(
    <GeminiDock
      roomId="7d8f1f3e-2c1a-4a7e-9c55-1b2a3c4d5e6f"
      settings={{ source: "th", target: "en", glossary: "" }}
      onSettings={() => {}}
      onPublish={() => {}}
    />,
  );
  const select = screen.getByLabelText("แหล่งเสียง") as HTMLSelectElement;
  expect([...select.options].map((o) => [o.text, o.disabled])).toEqual([
    ["ไมค์จาก Chrome (เครื่องนี้)", false],
    ["[ไมค์มือถือ] iPhone ผู้พูด", false],
    ["[ไมค์มือถือ] มือถือ Android (กำลังเชื่อมต่อ…)", true],
  ]);
  fireEvent.change(select, { target: { value: "phone-1" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "เริ่มแปลจาก iPhone ผู้พูด" }));
  });
  expect(getUserMedia).not.toHaveBeenCalled();
  // jsdom has no AudioContext, so the run fails after picking the stream; the phone's track must survive it.
  expect(mocks.stopTrack).not.toHaveBeenCalled();
});
