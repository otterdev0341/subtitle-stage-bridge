import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Envelope = { payload: Record<string, unknown> };
type Channel = {
  handler: (m: Envelope) => void;
  on: (a: unknown, b: unknown, h: (m: Envelope) => void) => Channel;
  subscribe: (cb: (s: string) => void) => Channel;
  send: (m: Envelope) => Promise<string>;
};
const bus = vi.hoisted(() => ({
  channels: [] as Channel[],
  messages: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/room-access", () => ({
  canShareInRoom: () => true,
  getRoomAccess: async () => ({ is_open: true, is_owner: true, signaling_key: "k1" }),
}));
vi.mock("@/lib/realtime-room", () => ({
  workerInterval: () => () => undefined,
  roomRealtime: () => ({
    channel: () => {
      const channel: Channel = {
        handler: () => {},
        on: (_a, _b, h) => {
          channel.handler = h;
          return channel;
        },
        subscribe: (cb) => {
          bus.channels.push(channel);
          cb("SUBSCRIBED");
          return channel;
        },
        send: (m) => {
          const copy = JSON.parse(JSON.stringify(m)) as Envelope;
          bus.messages.push(copy.payload);
          bus.channels.filter((c) => c !== channel).forEach((c) => c.handler(copy));
          return Promise.resolve("ok");
        },
      };
      return channel;
    },
    removeChannel: async (c: Channel) => {
      bus.channels = bus.channels.filter((x) => x !== c);
    },
  }),
}));

import {
  MIC_STALE_MS,
  defaultMicName,
  dropStaleMics,
  upsertMic,
  useMicListener,
  useMicSender,
} from "@/lib/remote-mic";

/** A loopback RTCPeerConnection: the answerer's tracks show up on the offerer's ontrack. */
class FakePeer {
  static all: FakePeer[] = [];
  transceivers: string[] = [];
  tracks: MediaStreamTrack[] = [];
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: RTCSessionDescriptionInit | null = null;
  connectionState = "new";
  ontrack: ((e: { streams: MediaStream[]; track: MediaStreamTrack }) => void) | null = null;
  onicecandidate: ((e: { candidate: null }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  constructor() {
    FakePeer.all.push(this);
  }
  addTransceiver(kind: string) {
    this.transceivers.push(kind);
  }
  addTrack(track: MediaStreamTrack) {
    this.tracks.push(track);
  }
  async createOffer() {
    return { type: "offer" as const, sdp: `offer:${this.transceivers.join(",")}` };
  }
  async createAnswer() {
    return { type: "answer" as const, sdp: `answer:${this.tracks.length}` };
  }
  async setLocalDescription(d: RTCSessionDescriptionInit) {
    this.localDescription = d;
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteDescription = d;
    if (d.type === "answer") {
      // Deliver the sender's track to the listener once the answer lands.
      const sender = FakePeer.all.find(
        (p) => p.localDescription === d || p.localDescription?.sdp === d.sdp,
      );
      const track = sender?.tracks[0];
      if (track)
        this.ontrack?.({
          streams: [{ id: "remote", getTracks: () => [track] } as unknown as MediaStream],
          track,
        });
    }
  }
  async addIceCandidate() {}
  close() {
    this.connectionState = "closed";
  }
}

beforeEach(() => {
  bus.channels = [];
  bus.messages = [];
  FakePeer.all = [];
  vi.stubGlobal("RTCPeerConnection", FakePeer);
  const track = {
    kind: "audio",
    stop: vi.fn(),
    addEventListener: vi.fn(),
  } as unknown as MediaStreamTrack;
  const mic = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: { getUserMedia: vi.fn(async () => mic) },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("names phones and computers so the translator knows which mic is which", () => {
  expect(defaultMicName("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)")).toBe("iPhone");
  expect(defaultMicName("Mozilla/5.0 (Linux; Android 14)")).toBe("มือถือ Android");
  expect(defaultMicName("Mozilla/5.0 (Windows NT 10.0)")).toBe("คอมพิวเตอร์อีกเครื่อง");
});

it("keeps a connected mic's stream when it re-announces and drops silent mics", () => {
  const stream = {} as MediaStream;
  let list = upsertMic([], "a", "iPhone", 0);
  list = list.map((m) => ({ ...m, stream }));
  list = upsertMic(list, "a", "iPhone ผู้พูด", 1000);
  expect(list).toEqual([{ id: "a", name: "iPhone ผู้พูด", kind: "mobile", stream, seenAt: 1000 }]);
  expect(dropStaleMics(list, 1000 + MIC_STALE_MS)).toHaveLength(1);
  expect(dropStaleMics(list, 1001 + MIC_STALE_MS)).toHaveLength(0);
});

it("a phone's microphone reaches the translating machine as a receive-only audio stream", async () => {
  const listener = renderHook(() => useMicListener("room-1"));
  await act(async () => {});
  const sender = renderHook(() => useMicSender("room-1"));
  await act(async () => {
    await sender.result.current.start("iPhone");
  });
  await act(async () => {});
  expect(sender.result.current.state).toBe("waiting");
  const mics = listener.result.current.mics;
  expect(mics).toHaveLength(1);
  expect(mics[0]!.name).toBe("iPhone");
  expect(mics[0]!.stream).not.toBeNull();
  // The listener only ever receives: its offer carries one receive-only audio line and no tracks.
  const listenerPeer = FakePeer.all[0]!;
  expect(listenerPeer.transceivers).toEqual(["audio"]);
  expect(listenerPeer.tracks).toHaveLength(0);
  expect(FakePeer.all[1]!.tracks).toHaveLength(1);

  act(() => sender.result.current.stop());
  await act(async () => {});
  expect(bus.messages.some((m) => m["action"] === "bye")).toBe(true);
  expect(listener.result.current.mics).toHaveLength(0);
});
