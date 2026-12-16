import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";

const assets = new Map([
  ["/camera", ["text/html", readFileSync(new URL("camera.html", import.meta.url))]],
  ["/sender.js", ["text/javascript", readFileSync(new URL("sender.js", import.meta.url))]],
  ["/healthz", ["application/json", '{"ok":true}']],
]);
const send = (socket, value) => socket.send(JSON.stringify(value));
const open = (socket) => socket?.readyState === WebSocket.OPEN;
const MAX_FRAME = 512 * 1024;
const MAX_QUEUE = 6 * 1024 * 1024;
const MAX_SESSIONS = 8;

function verify(message, secret, challenge, now) {
  const { body, signature, monitor } = JSON.parse(message);
  if (
    typeof body !== "string" ||
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    return null;
  const expected = createHmac("sha256", secret)
    .update("camera-lease-v2:" + body)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return null;
  const grant = JSON.parse(body);
  if (
    grant.challenge !== challenge ||
    !/^[a-f0-9]{64}$/.test(grant.scope) ||
    !/^[a-f0-9]{64}$/.test(grant.roomScope) ||
    ![0, 1, 3, 5].includes(grant.delay) ||
    !Number.isSafeInteger(grant.expires) ||
    grant.expires <= now ||
    grant.expires > now + 15000
  )
    return null;
  return { ...grant, monitor: monitor === true };
}

// Measure the phone-to-relay path before the intentional playout delay. No device
// identifier, IP address, SSID or throughput estimate from another client is used.
const networkKind = (value) =>
  ["wifi", "cellular", "ethernet", "offline", "other"].includes(value) ? value : "unknown";

function startMonitor(session, sender, hello) {
  const now = performance.now();
  session.metrics = {
    since: now,
    received: 0,
    count: 0,
    last: null,
    jitter: 0,
    network: networkKind(hello.network),
    rtt: null,
    ping: null,
    reportToSender: hello.monitor === true,
  };
  const m = session.metrics;
  sender.on("pong", (data) => {
    if (m.ping === null || data.toString() !== String(m.ping)) return;
    m.rtt = Math.round(performance.now() - m.ping);
    m.ping = null;
  });
  m.ping = now;
  sender.ping(String(now));
}

function reportNetwork(session) {
  const m = session.metrics;
  const now = performance.now();
  if (!m || now - m.since < 1000 || !open(session.publisher) || !open(session.receiver)) return;
  const elapsed = now - m.since;
  const stats = {
    type: "network",
    network: m.network,
    kbps: Math.round((m.received * 8) / elapsed),
    fps: Math.round((m.count * 1000) / elapsed),
    rttMs: m.ping !== null && now - m.ping > 2500 ? null : m.rtt,
    jitterMs: Math.round(m.jitter),
    ageMs: m.last === null ? null : Math.round(now - m.last),
  };
  if (session.monitor && session.receiver.bufferedAmount < 65536) send(session.receiver, stats);
  if (m.reportToSender && session.publisher.bufferedAmount < 65536) send(session.publisher, stats);
  m.received = m.count = 0;
  m.since = now;
  if (m.ping === null || now - m.ping > 3500) {
    m.ping = now;
    session.publisher.ping(String(now));
  }
}

// A complete VP8 frame per message, prefixed with its relative capture time in ms.
// Schedule from the media timeline, so a burst after Wi-Fi jitter plays at normal speed.
function queueFrame(session, data) {
  if (data.length < 7) return false;
  const pts = data.readUInt32BE(0);
  const key = (data[4] & 1) === 0;
  if (key) {
    if (data.length < 14 || data.readUIntBE(7, 3) !== 0x9d012a) return false;
    const width = data.readUInt16LE(10) & 0x3fff,
      height = data.readUInt16LE(12) & 0x3fff;
    if (!width || !height || width > 1920 || height > 1920 || width * height > 1920 * 1080)
      return false;
  }
  const now = performance.now();
  if (session.lastPts === null) {
    if (!key) return false;
    session.base = now - pts + session.delay * 1000;
  } else if (pts <= session.lastPts || pts - session.lastPts > 10000) return false;
  const m = session.metrics;
  if (m) {
    if (m.last !== null) {
      const deviation = Math.abs(now - m.last - (pts - session.lastPts));
      m.jitter += (deviation - m.jitter) / 16;
    }
    m.received += data.length;
    m.count++;
    m.last = now;
  }
  session.lastPts = pts;
  session.lastSeen = Date.now();
  if (now - session.rateStart >= 1000) {
    session.rateStart = now;
    session.frames = 0;
    session.bytes = 0;
  }
  session.bytes += data.length;
  const due = session.base + pts;
  if (
    ++session.frames > 75 ||
    session.bytes > 1500000 ||
    due > now + session.delay * 1000 + 1500 ||
    session.queue.length >= 400 ||
    session.queued + data.length > MAX_QUEUE
  )
    return false;
  session.queued += data.length;
  session.queue.push({ data, due, key });
  if (!session.timer) drain(session);
  return true;
}
function drain(s) {
  s.timer = null;
  if (!open(s.receiver) || !open(s.publisher) || Date.now() >= s.expires) return s.stop();
  while (s.queue.length) {
    const frame = s.queue[0];
    const wait = frame.due - performance.now();
    if (wait > 0) {
      s.timer = setTimeout(() => drain(s), Math.ceil(wait));
      return;
    }
    s.queue.shift();
    s.queued -= frame.data.length;
    if (wait < -350 || s.receiver.bufferedAmount > 1024 * 1024) {
      s.needsKey = true;
      continue;
    }
    if (s.needsKey && !frame.key) continue;
    s.needsKey = false;
    s.receiver.send(frame.data);
  }
}

export function cameraServer({ secret, origins }) {
  if (!secret || secret.length < 32 || !origins?.length)
    throw new Error("Set CAMERA_RELAY_SECRET (32+ characters) and CAMERA_ORIGINS");
  const server = createServer((req, res) => {
    const asset = assets.get(req.url);
    if (!asset || req.method !== "GET") return res.writeHead(404).end();
    res.writeHead(200, {
      "content-type": asset[0] + "; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "permissions-policy": "camera=(self), microphone=()",
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",
    });
    res.end(asset[1]);
  });
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_FRAME,
    perMessageDeflate: false,
  });
  // Serialize PIN attempts across the room's Decks. Only a signed decision
  // for this socket's nonce can pair it. Regular renewals cannot authorize video.
  const checking = new Map();
  function decide(target, admission) {
    const attempt = checking.get(target.roomScope);
    if (!attempt || attempt.target !== target || attempt.nonce !== admission.nonce) return;
    checking.delete(target.roomScope);
    const { sender, key, hello, accept } = attempt;
    if (!open(sender)) return;
    if (admission.result !== "approved") {
      if (admission.result === "locked") return sender.close(4429, "pin locked");
      return sender.close(4401, "wrong pin");
    }
    if (invites.get(key) !== target || !open(target.receiver) || Date.now() >= target.inviteUntil)
      return sender.close(1008, "invalid invite");
    invites.delete(key);
    accept();
    target.publisher = sender;
    target.lastSeen = Date.now();
    send(sender, { type: "ready", codec: "vp8", delay: target.delay });
    send(target.receiver, { type: "paired", nickname: hello.nickname });
    if (target.monitor || hello.monitor) startMonitor(target, sender, hello);
  }
  const sessions = new Map(),
    invites = new Map();
  server.on("upgrade", (req, socket, head) => {
    if (
      !["/v1/receive", "/v1/publish"].includes(req.url) ||
      sockets.clients.size >= 48 ||
      (req.headers.origin ? !origins.includes(req.headers.origin) : req.url !== "/v1/publish")
    )
      return socket.destroy();
    sockets.handleUpgrade(req, socket, head, (ws) => sockets.emit("connection", ws, req));
  });
  sockets.on("connection", (ws, req) => {
    const receiving = req.url === "/v1/receive";
    const challenge = randomUUID();
    const deadline = setTimeout(() => ws.terminate(), 8000);
    let session, pending;
    if (receiving) send(ws, { challenge });
    ws.on("close", () => {
      clearTimeout(deadline);
      if (pending && checking.get(pending.target.roomScope) === pending)
        checking.delete(pending.target.roomScope);
      session?.stop();
    });
    ws.on("error", () => ws.terminate());
    ws.on("message", (data, binary) => {
      try {
        if (!open(ws)) return;
        if (binary) {
          if (receiving || !session || session.expires <= Date.now() || !queueFrame(session, data))
            ws.close(1008, "invalid frame");
          return;
        }
        if (data.length > 1024) return ws.close(1008);
        if (receiving) {
          const grant = verify(data.toString(), secret, challenge, Date.now());
          if (!grant) return ws.close(1008, "invalid grant");
          if (session) {
            if (
              session.scope !== grant.scope ||
              session.roomScope !== grant.roomScope ||
              session.delay !== grant.delay ||
              session.expires <= Date.now()
            )
              return session.stop();
            session.expires = Math.max(session.expires, grant.expires);
            if (grant.admission) decide(session, grant.admission);
            return;
          }
          if (grant.admission) return ws.close(1008, "initial lease required");
          if (sessions.has(grant.scope) || sessions.size >= MAX_SESSIONS)
            return ws.close(1013, "busy");
          clearTimeout(deadline);
          const key = randomBytes(24).toString("base64url");
          const current = {
            ...grant,
            receiver: ws,
            publisher: null,
            inviteUntil: Date.now() + 120000,
            lastPts: null,
            queue: [],
            queued: 0,
            rateStart: 0,
            frames: 0,
            bytes: 0,
            stop() {
              if (sessions.get(current.scope) !== current) return;
              const attempt = checking.get(current.roomScope);
              if (attempt?.target === current) {
                checking.delete(current.roomScope);
                attempt.sender.close(1008, "session ended");
              }
              sessions.delete(current.scope);
              invites.delete(key);
              clearTimeout(current.timer);
              current.queue.length = 0;
              if (open(ws)) ws.close(1000, "session ended");
              if (open(current.publisher)) current.publisher.close(1000, "session ended");
            },
          };
          session = current;
          sessions.set(session.scope, session);
          invites.set(key, session);
          send(ws, { type: "invite", key, expires: session.inviteUntil });
        } else {
          const hello = JSON.parse(data.toString());
          if (session?.metrics && hello.type === "network") {
            session.metrics.network = networkKind(hello.network);
            return;
          }
          const { key } = hello;
          const target = invites.get(key);
          if (
            session ||
            pending ||
            !target ||
            !open(target.receiver) ||
            Date.now() >= Math.min(target.expires, target.inviteUntil)
          )
            return ws.close(1008, "invalid invite");
          if (typeof hello.pin !== "string" || !/^[0-9]{6}$/.test(hello.pin))
            return ws.close(4401, "pin required");
          if (checking.has(target.roomScope)) return ws.close(4409, "check pending");
          const nonce = randomUUID();
          const proof = createHmac("sha256", secret)
            .update(JSON.stringify(["camera-pin-v1", target.challenge, nonce, hello.pin]))
            .digest("hex");
          const nickname =
            typeof hello.nickname === "string"
              ? hello.nickname
                  .replace(/[\p{Cc}\p{Bidi_Control}]/gu, "")
                  .trim()
                  .slice(0, 32)
              : "";
          pending = {
            target,
            sender: ws,
            nonce,
            key,
            hello: {
              nickname,
              monitor: hello.monitor === true,
              network: networkKind(hello.network),
            },
            accept: () => {
              clearTimeout(deadline);
              session = target;
              pending = undefined;
            },
          };
          checking.set(target.roomScope, pending);
          send(target.receiver, { type: "pin-check", nonce, proof });
        }
      } catch {
        ws.close(1008, "invalid message");
      }
    });
  });
  const watchdog = setInterval(() => {
    for (const s of sessions.values()) {
      const now = Date.now();
      if (
        now >= s.expires ||
        (s.publisher
          ? now - s.lastSeen > (s.lastPts === null ? 45000 : 10000)
          : now >= s.inviteUntil)
      )
        s.stop();
      else reportNetwork(s);
    }
  }, 250);
  watchdog.unref();
  server.on("close", () => {
    clearInterval(watchdog);
    sockets.close();
  });
  server.shutdown = () => {
    for (const s of sessions.values()) s.stop();
    for (const ws of sockets.clients) ws.terminate();
    server.close();
  };
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = cameraServer({
    secret: process.env.CAMERA_RELAY_SECRET,
    origins: process.env.CAMERA_ORIGINS?.split(",").map((s) => new URL(s.trim()).origin),
  });
  const port = Number(process.env.PORT || 5190);
  server.listen(port, process.env.HOST || "127.0.0.1", () =>
    console.log("Camera relay listening on port", port),
  );
  process.once("SIGTERM", () => server.shutdown());
  process.once("SIGINT", () => server.shutdown());
}
