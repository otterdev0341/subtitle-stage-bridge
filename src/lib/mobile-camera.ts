import { roomRealtime } from "./realtime-room";

type Signal = {
  from: string;
  to?: string;
  hello?: string;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  left?: boolean;
};

type Options = {
  topic: string;
  source?: { stream: MediaStream; nickname: string };
  onReady?: () => void;
  onConnected: (stream: MediaStream, nickname: string) => void;
  onEnd: (message: string) => void;
};

// One private-to-the-pair topic per QR. No room broadcast credentials, video,
// PIN or microphone tracks are carried by the signaling channel.
export function mobileCameraPeer({ topic, source, onReady, onConnected, onEnd }: Options) {
  const id = crypto.randomUUID();
  const rtc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] });
  const client = roomRealtime();
  const channel = client.channel("mobile-camera-" + topic, {
    config: { broadcast: { self: false, ack: true } },
  });
  let peer = "",
    name = "",
    closed = false,
    connected = false,
    subscribed = false;
  let video = source?.stream;
  let control: RTCDataChannel | undefined;
  let timeout: ReturnType<typeof setTimeout>;
  let grace: ReturnType<typeof setTimeout> | undefined;
  const pending: RTCIceCandidateInit[] = [];
  const send = (body: Omit<Signal, "from" | "to">) => {
    if (!closed)
      void channel.send({
        type: "broadcast",
        event: "pair",
        payload: { from: id, to: peer, ...body },
      });
  };
  function close() {
    if (closed) return;
    if (peer && subscribed) send({ left: true });
    closed = true;
    clearTimeout(timeout);
    clearTimeout(grace);
    control?.close();
    rtc.close();
    video?.getTracks().forEach((track) => track.stop());
    void client.removeChannel(channel);
  }
  function fail(message = "เชื่อมต่อกล้องไม่ได้ ลองใช้ Wi-Fi เดียวกันแล้วสร้าง QR ใหม่") {
    if (closed) return;
    close();
    onEnd(message);
  }
  function report() {
    if (
      closed ||
      connected ||
      !video ||
      rtc.connectionState !== "connected" ||
      control?.readyState !== "open"
    )
      return;
    connected = true;
    clearTimeout(timeout);
    onConnected(video, name);
  }
  function bind(data: RTCDataChannel) {
    control = data;
    data.onopen = report;
    data.onclose = () => fail("การส่งภาพสิ้นสุดแล้ว");
    report();
  }
  if (source) {
    rtc.ondatachannel = (e) => bind(e.channel);
    for (const track of source.stream.getVideoTracks()) rtc.addTrack(track, source.stream);
  } else {
    rtc.addTransceiver("video", { direction: "recvonly" });
    bind(rtc.createDataChannel("camera"));
    rtc.ontrack = ({ track }) => {
      if (track.kind !== "video" || closed) return;
      video = new MediaStream([track]);
      track.onended = () => fail("มือถือหยุดส่งภาพแล้ว");
      report();
    };
  }
  rtc.onconnectionstatechange = () => {
    if (closed) return;
    clearTimeout(grace);
    if (rtc.connectionState === "failed" || rtc.connectionState === "closed") fail();
    else if (rtc.connectionState === "disconnected") grace = setTimeout(() => fail(), 8000);
    else report();
  };
  rtc.onicecandidate = ({ candidate }) => {
    if (candidate) send({ candidate: candidate.toJSON() });
  };
  async function receive(signal: Signal) {
    if (closed || !signal?.from || signal.from === id || (signal.to && signal.to !== id)) return;
    if (!peer) {
      if (!source && typeof signal.hello === "string") {
        peer = signal.from;
        name = signal.hello
          .replace(/[\p{Cc}\p{Bidi_Control}]/gu, "")
          .trim()
          .slice(0, 32);
        clearTimeout(timeout);
        timeout = setTimeout(() => fail(), 20000);
        const offer = await rtc.createOffer();
        await rtc.setLocalDescription(offer);
        send({ description: offer });
        return;
      }
      if (
        !source ||
        signal.to !== id ||
        (!signal.candidate && signal.description?.type !== "offer")
      )
        return;
      peer = signal.from;
    }
    if (signal.from !== peer || signal.to !== id) return;
    if (signal.left) return fail("การส่งภาพสิ้นสุดแล้ว");
    if (signal.candidate) {
      if (rtc.remoteDescription) await rtc.addIceCandidate(signal.candidate);
      else if (pending.length < 64) pending.push(signal.candidate);
    }
    if (signal.description?.type === (source ? "offer" : "answer") && !rtc.remoteDescription) {
      await rtc.setRemoteDescription(signal.description);
      for (const candidate of pending.splice(0)) await rtc.addIceCandidate(candidate);
      if (source) {
        const answer = await rtc.createAnswer();
        await rtc.setLocalDescription(answer);
        send({ description: answer });
      }
    }
  }
  timeout = setTimeout(() => fail(), 20000);
  channel
    .on("broadcast", { event: "pair" }, ({ payload }) => {
      void receive(payload).catch(() => fail());
    })
    .subscribe((status) => {
      if (closed) return;
      if (status === "SUBSCRIBED" && !subscribed) {
        subscribed = true;
        if (source) send({ hello: source.nickname });
        else {
          clearTimeout(timeout);
          timeout = setTimeout(() => fail("QR หมดอายุ กรุณาสร้าง QR ใหม่"), 120000);
          onReady?.();
        }
      }
      if (!connected && ["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) fail();
    });
  return close;
}
