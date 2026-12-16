import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { roomRealtime, workerInterval } from "./realtime-room";
import { canShareInRoom, getRoomAccess } from "./room-access";

/**
 * Remote microphones: a phone or a second computer sends its microphone to the machine
 * that runs translation, over WebRTC, on a channel of its own. It is separate from the
 * screen/stage protocol so the simple single-computer present mode can receive a mic
 * without becoming a director, and a mic never reaches the projector screens.
 *
 * The listener announces itself; each mic answers; the listener offers a receive-only
 * audio connection, and the mic answers with its track.
 */

export type RemoteMicKind = "tauri" | "presenter" | "mobile" | "web";

type MicMessage = {
  action: "listen" | "mic" | "offer" | "answer" | "candidate" | "bye";
  from: string;
  to?: string;
  name?: string;
  kind?: RemoteMicKind;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
};

export type RemoteMic = {
  id: string;
  name: string;
  kind: RemoteMicKind;
  stream: MediaStream | null;
  seenAt: number;
};

export function inferMicKind(name: string, explicit?: RemoteMicKind): RemoteMicKind {
  if (explicit) return explicit;
  if (/tauri|audio bridge|companion/i.test(name)) return "tauri";
  if (/presenter|deck|สไลด์|จอ/i.test(name)) return "presenter";
  if (/iphone|ipad|android|มือถือ/i.test(name)) return "mobile";
  return "web";
}

export function micKindLabel(kind: RemoteMicKind | "local"): string {
  switch (kind) {
    case "local":
      return "ไมค์จาก Chrome (เครื่องนี้)";
    case "tauri":
      return "Live Relay App (Desktop)";
    case "presenter":
      return "Share Presenter (Chrome)";
    case "mobile":
      return "ไมค์มือถือ";
    default:
      return "ไมค์จากเบราว์เซอร์อื่น";
  }
}

const ICE = [{ urls: "stun:stun.l.google.com:19302" }];
const ANNOUNCE_MS = 4000;
/** A mic that has not answered for this long is dropped from the list. */
export const MIC_STALE_MS = 15_000;

export const MIC_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: 1,
};

export function defaultMicName(userAgent: string): string {
  if (/iPhone/i.test(userAgent)) return "iPhone";
  if (/iPad/i.test(userAgent)) return "iPad";
  if (/Android/i.test(userAgent)) return "มือถือ Android";
  return "คอมพิวเตอร์อีกเครื่อง";
}

/** Merges an announcement into the list, keeping the stream of a mic that is already connected. */
export function upsertMic(
  list: readonly RemoteMic[],
  id: string,
  name: string,
  now: number,
  kind?: RemoteMicKind,
) {
  const resolvedKind = inferMicKind(name, kind);
  const found = list.find((m) => m.id === id);
  if (found)
    return list.map((m) => (m.id === id ? { ...m, name, kind: resolvedKind, seenAt: now } : m));
  return [...list, { id, name, kind: resolvedKind, stream: null, seenAt: now }];
}

export function dropStaleMics(list: readonly RemoteMic[], now: number) {
  const fresh = list.filter((m) => now - m.seenAt <= MIC_STALE_MS);
  return fresh.length === list.length ? (list as RemoteMic[]) : fresh;
}

async function micChannel(roomId: string): Promise<RealtimeChannel> {
  const access = await getRoomAccess(roomId);
  if (!canShareInRoom(access)) throw new Error("ห้องปิดอยู่หรือไม่อนุญาตให้เชื่อมต่อ");
  return roomRealtime().channel(`room-mic-${access!.signaling_key}`, {
    config: { broadcast: { self: false, ack: false } },
  });
}

/**
 * Chrome only feeds a remote WebRTC track into Web Audio while the stream is also played by a
 * media element, so each received stream is kept playing on a muted audio element.
 */
function keepAudible(stream: MediaStream): () => void {
  if (typeof Audio === "undefined") return () => undefined;
  const el = new Audio();
  el.muted = true;
  el.srcObject = stream;
  void el.play().catch(() => undefined);
  return () => {
    el.pause();
    el.srcObject = null;
  };
}

/** The translating machine: lists remote mics in the room and receives their audio. */
export function useMicListener(roomId: string | undefined, enabled = true) {
  const [mics, setMics] = useState<RemoteMic[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!roomId || !enabled) return;
    let channel: RealtimeChannel | null = null;
    let stopTimer: (() => void) | null = null;
    let alive = true;
    const selfId = crypto.randomUUID();
    const peers = new Map<string, RTCPeerConnection>();
    const players = new Map<string, () => void>();
    const queued = new Map<string, RTCIceCandidateInit[]>();
    const send = (m: MicMessage) =>
      void channel?.send({ type: "broadcast", event: "mic", payload: m });
    const close = (id: string) => {
      peers.get(id)?.close();
      peers.delete(id);
      players.get(id)?.();
      players.delete(id);
      queued.delete(id);
    };
    const connect = async (id: string) => {
      if (peers.has(id)) return;
      const pc = new RTCPeerConnection({ iceServers: ICE });
      peers.set(id, pc);
      pc.addTransceiver("audio", { direction: "recvonly" });
      pc.onicecandidate = (e) => {
        if (e.candidate)
          send({ action: "candidate", from: selfId, to: id, candidate: e.candidate.toJSON() });
      };
      pc.ontrack = (e) => {
        const stream = e.streams[0] ?? new MediaStream([e.track]);
        players.get(id)?.();
        players.set(id, keepAudible(stream));
        setMics((list) => list.map((m) => (m.id === id ? { ...m, stream } : m)));
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          close(id);
          setMics((list) => list.map((m) => (m.id === id ? { ...m, stream: null } : m)));
        }
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      send({ action: "offer", from: selfId, to: id, sdp: offer });
    };
    void (async () => {
      try {
        channel = await micChannel(roomId);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "เชื่อมต่อไมค์ระยะไกลไม่สำเร็จ");
        return;
      }
      if (!alive) {
        void roomRealtime().removeChannel(channel);
        return;
      }
      channel
        .on("broadcast", { event: "mic" }, ({ payload }) => {
          const m = payload as MicMessage;
          if (!m?.from || m.from === selfId) return;
          if (m.action === "mic") {
            setMics((list) =>
              upsertMic(list, m.from, (m.name ?? "").slice(0, 40) || "ไมค์", Date.now(), m.kind),
            );
            if (!peers.has(m.from)) void connect(m.from).catch(() => close(m.from));
            return;
          }
          if (m.action === "bye") {
            close(m.from);
            setMics((list) => list.filter((x) => x.id !== m.from));
            return;
          }
          if (m.to !== selfId) return;
          const pc = peers.get(m.from);
          if (m.action === "answer" && m.sdp && pc) {
            void (async () => {
              await pc.setRemoteDescription(m.sdp!);
              for (const c of queued.get(m.from) ?? []) await pc.addIceCandidate(c);
              queued.delete(m.from);
            })().catch(() => close(m.from));
          } else if (m.action === "candidate" && m.candidate) {
            if (pc?.remoteDescription) void pc.addIceCandidate(m.candidate).catch(() => undefined);
            else queued.set(m.from, [...(queued.get(m.from) ?? []), m.candidate].slice(-64));
          }
        })
        .subscribe((status) => {
          if (status !== "SUBSCRIBED") return;
          setError("");
          send({ action: "listen", from: selfId });
          stopTimer?.();
          stopTimer = workerInterval(() => {
            send({ action: "listen", from: selfId });
            const now = Date.now();
            setMics((list) => {
              const fresh = dropStaleMics(list, now);
              for (const gone of list.filter((m) => !fresh.includes(m))) close(gone.id);
              return fresh;
            });
          }, ANNOUNCE_MS);
        });
    })();
    return () => {
      alive = false;
      stopTimer?.();
      for (const id of [...peers.keys()]) close(id);
      if (channel) void roomRealtime().removeChannel(channel);
      setMics([]);
    };
  }, [roomId, enabled]);
  return { mics, error };
}

export type MicSenderState = "idle" | "starting" | "waiting" | "live" | "error";

/** A phone or second computer: sends its microphone to whichever machine is translating. */
export function useMicSender(roomId: string) {
  const [state, setState] = useState<MicSenderState>("idle");
  const [error, setError] = useState("");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const stopRef = useRef<() => void>(() => undefined);

  const stop = useCallback(() => {
    stopRef.current();
    stopRef.current = () => undefined;
    setStream(null);
    setState("idle");
  }, []);

  const start = useCallback(
    async (name: string, deviceId?: string) => {
      stopRef.current();
      setState("starting");
      setError("");
      let mic: MediaStream;
      try {
        mic = await navigator.mediaDevices.getUserMedia({
          audio: { ...MIC_CONSTRAINTS, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) },
        });
      } catch {
        setState("error");
        setError("เปิดไมโครโฟนไม่สำเร็จ กรุณาอนุญาตไมค์ในเบราว์เซอร์แล้วลองใหม่");
        return;
      }
      let channel: RealtimeChannel;
      try {
        channel = await micChannel(roomId);
      } catch (e) {
        mic.getTracks().forEach((t) => t.stop());
        setState("error");
        setError(e instanceof Error ? e.message : "เข้าห้องไม่สำเร็จ");
        return;
      }
      const selfId = crypto.randomUUID();
      const peers = new Map<string, RTCPeerConnection>();
      const queued = new Map<string, RTCIceCandidateInit[]>();
      let stopTimer: (() => void) | null = null;
      let wakeLock: { release: () => Promise<void> } | null = null;
      const send = (m: MicMessage) =>
        void channel.send({ type: "broadcast", event: "mic", payload: m });
      const announce = () => send({ action: "mic", from: selfId, name });
      const refreshState = () =>
        setState(
          [...peers.values()].some((pc) => pc.connectionState === "connected") ? "live" : "waiting",
        );

      channel
        .on("broadcast", { event: "mic" }, ({ payload }) => {
          const m = payload as MicMessage;
          if (!m?.from || m.from === selfId) return;
          if (m.action === "listen") {
            announce();
            return;
          }
          if (m.to !== selfId) return;
          if (m.action === "offer" && m.sdp) {
            peers.get(m.from)?.close();
            const pc = new RTCPeerConnection({ iceServers: ICE });
            peers.set(m.from, pc);
            for (const track of mic.getAudioTracks()) pc.addTrack(track, mic);
            pc.onicecandidate = (e) => {
              if (e.candidate)
                send({
                  action: "candidate",
                  from: selfId,
                  to: m.from,
                  candidate: e.candidate.toJSON(),
                });
            };
            pc.onconnectionstatechange = () => {
              if (pc.connectionState === "failed" || pc.connectionState === "closed")
                peers.delete(m.from);
              refreshState();
            };
            void (async () => {
              await pc.setRemoteDescription(m.sdp!);
              for (const c of queued.get(m.from) ?? []) await pc.addIceCandidate(c);
              queued.delete(m.from);
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              send({ action: "answer", from: selfId, to: m.from, sdp: answer });
            })().catch(() => {
              pc.close();
              peers.delete(m.from);
            });
          } else if (m.action === "candidate" && m.candidate) {
            const pc = peers.get(m.from);
            if (pc?.remoteDescription) void pc.addIceCandidate(m.candidate).catch(() => undefined);
            else queued.set(m.from, [...(queued.get(m.from) ?? []), m.candidate].slice(-64));
          }
        })
        .subscribe((status) => {
          if (status !== "SUBSCRIBED") return;
          announce();
          stopTimer?.();
          stopTimer = workerInterval(announce, ANNOUNCE_MS);
        });

      // Keep a phone's screen on so the browser does not suspend the microphone.
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
        };
        wakeLock = (await nav.wakeLock?.request("screen")) ?? null;
      } catch {
        wakeLock = null;
      }

      for (const track of mic.getAudioTracks())
        track.addEventListener("ended", () => {
          stopRef.current();
          setStream(null);
          setState("error");
          setError("ไมโครโฟนหยุดทำงาน กรุณากดเริ่มส่งเสียงใหม่");
        });

      stopRef.current = () => {
        send({ action: "bye", from: selfId });
        stopTimer?.();
        for (const pc of peers.values()) pc.close();
        peers.clear();
        mic.getTracks().forEach((t) => t.stop());
        void wakeLock?.release().catch(() => undefined);
        void roomRealtime().removeChannel(channel);
      };
      setStream(mic);
      setState("waiting");
    },
    [roomId],
  );

  useEffect(() => () => stopRef.current(), []);
  return { state, error, stream, start, stop };
}
