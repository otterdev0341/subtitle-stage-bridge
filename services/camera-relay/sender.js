const key = location.hash.slice(1);
history.replaceState(null, "", location.pathname);
const form = document.querySelector("#join");
const pin = document.querySelector("#pin");
const nickname = document.querySelector("#nickname");
const start = document.querySelector("#start");
const stop = document.querySelector("#stop");
const video = document.querySelector("video");
const status = document.querySelector("#status");
let stream,
  socket,
  encoder,
  callback,
  ended = false;

function finish(message) {
  if (ended) return;
  ended = true;
  if (callback) video.cancelVideoFrameCallback(callback);
  if (encoder && encoder.state !== "closed") encoder.close();
  stream?.getTracks().forEach((track) => track.stop());
  socket?.close();
  video.srcObject = null;
  pin.value = "";
  form.hidden = stop.hidden = video.hidden = start.hidden = true;
  status.textContent = message + " · สแกน QR ใหม่เพื่อเชื่อมต่ออีกครั้ง";
}

function encode() {
  const width = 1280,
    height = 720;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  let last = -Infinity,
    lastKey = -Infinity,
    forceKey = true;
  const epoch = performance.now();
  encoder = new VideoEncoder({
    error: () => finish("เข้ารหัสภาพไม่ได้"),
    output(chunk) {
      if (ended || socket.readyState !== WebSocket.OPEN) return;
      if (socket.bufferedAmount > 512 * 1024) {
        forceKey = true;
        return;
      }
      const data = new Uint8Array(4 + chunk.byteLength);
      new DataView(data.buffer).setUint32(0, Math.round(chunk.timestamp / 1000));
      chunk.copyTo(data.subarray(4));
      socket.send(data);
    },
  });
  encoder.configure({
    codec: "vp8",
    width,
    height,
    bitrate: 1800000,
    framerate: 24,
    latencyMode: "realtime",
  });
  function frame(now) {
    if (ended) return;
    callback = video.requestVideoFrameCallback(frame);
    const pts = Math.max(0, Math.round(now - epoch));
    if (pts - last < 40 || encoder.encodeQueueSize > 2 || !video.videoWidth || !video.videoHeight)
      return;
    last = pts;
    const scale = Math.min(width / video.videoWidth, height / video.videoHeight);
    const w = video.videoWidth * scale,
      h = video.videoHeight * scale;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(video, (width - w) / 2, (height - h) / 2, w, h);
    const sample = new VideoFrame(canvas, { timestamp: pts * 1000 });
    const keyFrame = forceKey || pts - lastKey >= 1000;
    if (keyFrame) {
      lastKey = pts;
      forceKey = false;
    }
    try {
      encoder.encode(sample, { keyFrame });
    } catch {
      finish("ส่งเฟรมไม่ได้");
    } finally {
      sample.close();
    }
  }
  callback = video.requestVideoFrameCallback(frame);
}

if (!/^[a-zA-Z0-9_-]{32}$/.test(key)) {
  status.textContent = "สแกน QR จากหน้า Deck ของเจ้าของห้องเพื่อเริ่ม";
} else if (
  !window.isSecureContext ||
  !navigator.mediaDevices?.getUserMedia ||
  !window.VideoEncoder ||
  !video.requestVideoFrameCallback ||
  !(
    await VideoEncoder.isConfigSupported({
      codec: "vp8",
      width: 1280,
      height: 720,
      bitrate: 1800000,
      framerate: 24,
    }).catch(() => null)
  )?.supported
) {
  status.textContent = "กรุณาใช้ Chrome บน Android ที่รองรับ VP8 ผ่าน HTTPS";
} else {
  status.textContent = "พร้อมเชื่อมต่อ";
  start.disabled = false;
}
function retry(message) {
  start.disabled = false;
  pin.disabled = nickname.disabled = false;
  pin.setAttribute("aria-invalid", "true");
  status.textContent = message;
  pin.focus();
}
form.onsubmit = (e) => {
  e.preventDefault();
  if (ended || start.disabled) return;
  if (!/^[0-9]{6}$/.test(pin.value)) return retry("กรุณากรอก PIN ห้องให้ครบ 6 หลัก");
  pin.removeAttribute("aria-invalid");
  pin.disabled = nickname.disabled = true;
  start.disabled = true;
  status.textContent = "กำลังเชื่อมต่อ…";
  socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/v1/publish",
  );
  socket.onopen = () => {
    socket.send(JSON.stringify({ key, pin: pin.value, nickname: nickname.value.trim() }));
    pin.value = "";
  };
  socket.onclose = (event) => {
    if (ended) return;
    if (event.code === 4401) return retry("PIN ไม่ถูกต้อง กรุณากรอกใหม่");
    if (event.code === 4409) return retry("มีอีกกล้องกำลังตรวจ PIN กรุณาลองอีกครั้ง");
    finish(event.code === 4429 ? "กรอก PIN ผิดหลายครั้ง กรุณารอ 5 นาที" : "การเชื่อมต่อสิ้นสุดหรือลิงก์หมดอายุ");
  };
  socket.onerror = () => finish("เชื่อมต่อไม่ได้");
  socket.onmessage = async (event) => {
    if (JSON.parse(event.data).type !== "ready" || ended) return;
    form.hidden = true;
    status.textContent = "รออนุญาตใช้กล้อง";
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 24, max: 25 },
        },
      });
      if (ended) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.getVideoTracks()[0].onended = () => finish("กล้องหยุดทำงาน");
      video.srcObject = stream;
      video.hidden = stop.hidden = false;
      start.hidden = true;
      await video.play();
      if (ended) return;
      encode();
      status.textContent = "กำลังส่งภาพให้ทีมควบคุม";
    } catch {
      finish("เปิดกล้องไม่ได้ โปรดตรวจสิทธิ์กล้อง");
    }
  };
};
stop.onclick = () => finish("หยุดส่งภาพแล้ว");
window.addEventListener("pagehide", () => finish("ปิดหน้ากล้องแล้ว"));
