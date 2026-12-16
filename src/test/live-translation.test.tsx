import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GeminiDock } from "@/components/stage/GeminiDock";
import type { GeminiMessage } from "@/lib/gemini-session";

const api = vi.hoisted(() => ({
  translate: vi.fn(),
  audio: vi.fn(),
  ports: [] as Array<{ onmessage: ((e: { data: Float32Array }) => void) | null }>,
  message: (_msg: GeminiMessage) => {},
}));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<typeof import("@tanstack/react-start")>()),
  useServerFn: () => api.translate,
}));
vi.mock("@/lib/gemini-session", () => ({
  GeminiSession: class {
    constructor(options: { onMessage: typeof api.message }) {
      api.message = options.onMessage;
    }
    sendAudio = api.audio;
    start() {}
    stop() {}
  },
}));
afterEach(() => {
  cleanup();
  api.ports.length = 0;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});
async function startDock() {
  const stream = { getTracks: () => [], getAudioTracks: () => [] };
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => stream } });
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => "blob:test";
      static override revokeObjectURL = vi.fn();
    },
  );
  vi.stubGlobal(
    "AudioContext",
    class {
      audioWorklet = { addModule: vi.fn() };
      createGain = () => ({ gain: { value: 0 }, connect: vi.fn() });
      createMediaStreamSource = () => ({ connect: vi.fn() });
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn();
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = { onmessage: null };
      constructor() {
        api.ports.push(this.port);
      }
      connect = (node: unknown) => node;
    },
  );
  const publish = vi.fn();
  render(
    <GeminiDock
      settings={{ source: "th", target: "en", glossary: "" }}
      onSettings={vi.fn()}
      onPublish={publish}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "เริ่มแปลจากไมค์เครื่องนี้" }));
  });
  return publish;
}
const transcript = (text: string) =>
  api.message({ serverContent: { inputTranscription: { text } } });

it("publishes by spoken order and starts a clean rolling line when direction flips", async () => {
  const publish = await startDock();
  let finish!: (value: { text: string }) => void;
  api.translate
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ text: "ทุกคน" });
  await act(async () => {
    transcript("สวัสดี");
    transcript("everyone");
  });
  expect(publish).not.toHaveBeenCalled();
  await act(async () => finish({ text: "hello" }));
  expect(publish.mock.calls).toEqual([
    ["สวัสดี", "hello", { source: "th", target: "en" }],
    ["everyone", "ทุกคน", { source: "en", target: "th" }],
  ]);
});

it("cancels pending translations on a language swap without waiting for old results", async () => {
  const publish = await startDock();
  let finish!: (value: { text: string }) => void;
  api.translate
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ text: "ใหม่" });
  act(() => transcript("ก่อนสลับภาษา"));
  const signal = api.translate.mock.calls[0]![0].signal as AbortSignal;
  fireEvent.click(screen.getByRole("button", { name: "สลับภาษา (S)" }));
  expect(signal.aborted).toBe(true);
  await act(async () => transcript("new phrase"));
  await act(async () => finish({ text: "old" }));
  expect(publish.mock.calls).toEqual([["new phrase", "ใหม่", { source: "en", target: "th" }]]);
});

it("publishes the last classic partial even when the next audio packet never arrives", async () => {
  vi.useFakeTimers();
  try {
    localStorage.setItem("relay-translate-mode-v2", "classic");
    const publish = await startDock();
    const output = (text: string) =>
      api.message({ serverContent: { outputTranscription: { text } } });
    act(() => {
      output("One");
      output(" more");
    });
    expect(publish.mock.calls).toEqual([["", "One"]]);
    act(() => vi.advanceTimersByTime(250));
    expect(publish).toHaveBeenLastCalledWith("", "One more");
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a visible loss count when the next clause succeeds immediately", async () => {
  const publish = await startDock();
  api.translate.mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce({ text: "next" });
  await act(async () => {
    transcript("คำแรก");
    transcript("คำต่อไป");
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(screen.getByText("แปลไม่สำเร็จ 1 วลีในรอบนี้")).toBeVisible();
});

it("keeps the previous sentence alongside a short new interpretation after a turn boundary", async () => {
  localStorage.setItem("relay-translate-mode-v2", "classic");
  const publish = await startDock();
  act(() => {
    api.message({
      serverContent: { outputTranscription: { text: "Welcome to our event." }, turnComplete: true },
    });
    api.message({ serverContent: { outputTranscription: { text: "Today" } } });
  });
  expect(publish).toHaveBeenLastCalledWith("", "Welcome to our event. Today");
});

it("rebuilds a stalled worklet with the same microphone and stops its watchdog on unmount", async () => {
  vi.useFakeTimers();
  try {
    await startDock();
    expect(api.ports).toHaveLength(1);
    act(() => vi.advanceTimersByTime(4100));
    expect(api.ports).toHaveLength(2);
    expect(api.ports[0]?.onmessage).toBeNull();
    act(() => api.ports[1]?.onmessage?.({ data: new Float32Array(1600).fill(0.2) }));
    expect(api.audio).toHaveBeenCalledWith(expect.any(String), true);
    expect(screen.queryByText(/ไม่ได้รับข้อมูลจากไมค์/)).toBeNull();
    cleanup();
    act(() => vi.advanceTimersByTime(8000));
    expect(api.ports).toHaveLength(2);
    expect(api.ports[1]?.onmessage).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
