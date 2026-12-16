import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { WebSocket } from "ws";
import { cameraServer } from "./server.mjs";
import { cameraPinProof, signCameraLease } from "../../src/lib/camera-lease.ts";

const pin = "012345";
const secret = randomBytes(32).toString("hex");
const origin = "https://app.test";
const message = async (ws) => (await once(ws, "message", { signal: AbortSignal.timeout(6000) }))[0];
const event = async (ws) => JSON.parse((await message(ws)).toString());
async function setup(t) {
  const server = cameraServer({ secret, origins: [origin] });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.shutdown());
  const url = "ws://127.0.0.1:" + server.address().port;
  const receive = async () => {
    const ws = new WebSocket(url + "/v1/receive", { origin });
    const { challenge } = await event(ws);
    const grant = async (delay = 0, session = "session", now = Date.now(), admission) =>
      signCameraLease(secret, challenge, "room", session, "source-c", delay, now, admission);
    const decide = async (request, delay = 0, override) => {
      assert.equal(request.type, "pin-check");
      assert.deepEqual(Object.keys(request).sort(), ["nonce", "proof", "type"]);
      const expected = await cameraPinProof(secret, challenge, request.nonce, pin);
      const result = override ?? (expected === request.proof ? "approved" : "wrong");
      const signed = await grant(delay, "session", Date.now(), { nonce: request.nonce, result });
      ws.send(JSON.stringify(signed));
      return signed;
    };
    return { ws, grant, decide };
  };
  const publish = async (key, entered = pin) => {
    const ws = new WebSocket(url + "/v1/publish");
    await once(ws, "open");
    ws.send(JSON.stringify({ key, pin: entered, nickname: "กล้องหน้าเวที" }));
    return ws;
  };
  return { receive, publish, url };
}
async function pair(t, delay) {
  const { receive, publish } = await setup(t);
  const { ws, grant, decide } = await receive();
  ws.send(JSON.stringify(await grant(delay)));
  const { key } = await event(ws);
  const request = event(ws);
  const sender = await publish(key);
  const check = await request;
  const paired = event(ws);
  await decide(check, delay);
  assert.equal((await event(sender)).type, "ready");
  assert.equal((await paired).type, "paired");
  return { ws, sender, grant, key, publish, receive };
}
function frame(pts) {
  // WebP's lossy image chunk is a real VP8 keyframe.
  const image = readFileSync(new URL("../../public/brand/otter.webp", import.meta.url));
  const at = image.indexOf("VP8 ");
  assert.ok(at > 0);
  const result = Buffer.concat([
    Buffer.alloc(4),
    image.subarray(at + 8, at + 8 + image.readUInt32LE(at + 4)),
  ]);
  result.writeUInt32BE(pts, 0);
  return result;
}
for (const delay of [0, 1, 3, 5]) {
  test("forwards VP8 in timestamp order with " + delay + "s delay", async (t) => {
    const { ws, sender } = await pair(t, delay);
    const first = frame(0),
      second = frame(130);
    const start = performance.now();
    sender.send(first);
    sender.send(second);
    assert.deepEqual(await message(ws), first);
    const ms = performance.now() - start;
    t.diagnostic("First video frame " + Math.round(ms) + " ms");
    assert.ok(ms >= delay * 1000 - 10 && ms < delay * 1000 + 800);
    assert.deepEqual(await message(ws), second);
    assert.ok(performance.now() - start >= delay * 1000 + 110);
  });
}
test("blocks expired, forged and replayed leases", async (t) => {
  const { receive } = await setup(t);
  const old = await receive();
  for (const lease of [await old.grant(), await old.grant(0, "session", Date.now() - 15000)]) {
    const { ws } = await receive();
    ws.send(JSON.stringify(lease));
    assert.equal((await once(ws, "close"))[0], 1008);
  }
  const { ws, grant } = await receive();
  const signed = await grant();
  ws.send(JSON.stringify({ ...signed, body: signed.body.replace('"delay":0', '"delay":3') }));
  assert.equal((await once(ws, "close"))[0], 1008);
  const expired = await receive();
  expired.ws.send(JSON.stringify(await expired.grant(0, "session", Date.now() - 15000)));
  assert.equal((await once(expired.ws, "close"))[0], 1008);
});
test("rejects QR reuse and duplicate deck, stops both peers on room rotation before delayed video", async (t) => {
  const { ws, sender, grant, key, publish, receive } = await pair(t, 1);
  const again = await publish(key);
  assert.equal((await once(again, "close"))[0], 1008);
  const other = await receive();
  other.ws.send(JSON.stringify(await other.grant(1)));
  assert.equal((await once(other.ws, "close"))[0], 1013);
  const end = Promise.all([once(ws, "close"), once(sender, "close")]);
  let seen = false;
  ws.on("message", () => (seen = true));
  sender.send(frame(0));
  ws.send(JSON.stringify(await grant(1, "rotated")));
  await end;
  assert.equal(seen, false);
});
test("expires receivers without renewal even if sender continues", async (t) => {
  const { receive } = await setup(t);
  const { ws, grant } = await receive();
  ws.send(JSON.stringify(await grant(0, "session", Date.now() - 11500)));
  assert.equal((await event(ws)).type, "invite");
  assert.equal((await once(ws, "close"))[0], 1000);
});
test("rejects a malformed video payload", async (t) => {
  const { sender } = await pair(t, 0);
  sender.send(Buffer.alloc(100));
  assert.equal((await once(sender, "close"))[0], 1008);
});

test("monitors mobile upload before buffering and reports a stalled sender and network change", async (t) => {
  const { receive, url } = await setup(t);
  const { ws, grant, decide } = await receive();
  ws.send(JSON.stringify({ ...(await grant(5)), monitor: true }));
  const { key } = await event(ws);
  const request = event(ws);
  const sender = new WebSocket(url + "/v1/publish");
  await once(sender, "open");
  sender.send(JSON.stringify({ key, pin, monitor: true, network: "wifi" }));
  const check = await request;
  const paired = event(ws);
  await decide(check, 5);
  assert.equal((await event(sender)).type, "ready");
  assert.equal((await paired).type, "paired");
  const reports = Promise.all([event(ws), event(sender)]);
  sender.send(frame(0));
  sender.send(frame(100));
  const [stats, phone] = await reports;
  assert.deepEqual(phone, stats);
  assert.equal(stats.network, "wifi");
  assert.equal(stats.type, "network");
  assert.ok(stats.kbps > 0 && stats.fps > 0 && stats.ageMs > 0);
  assert.ok(Number.isFinite(stats.rttMs) && stats.jitterMs > 0);
  sender.send(JSON.stringify({ type: "network", network: "cellular" }));
  const idle = await event(ws);
  assert.equal(idle.network, "cellular");
  assert.equal(idle.kbps, 0);
  assert.equal(idle.fps, 0);
  assert.ok(idle.ageMs > 1700);
});

test("QR alone never authorizes video, wrong PIN can retry and admission is bound to one connection", async (t) => {
  const { receive, publish } = await setup(t);
  const { ws, grant, decide } = await receive();
  ws.send(JSON.stringify(await grant()));
  const { key } = await event(ws);
  const missing = await publish(key, null);
  assert.equal((await once(missing, "close"))[0], 4401);
  const wrong = await publish(key, "999999");
  const rejected = once(wrong, "close");
  await decide(await event(ws));
  assert.equal((await rejected)[0], 4401);
  const early = await publish(key);
  const attempt = await event(ws);
  const disconnected = once(early, "close");
  early.send(frame(0));
  assert.equal((await disconnected)[0], 1008);
  const phone = await publish(key);
  const current = await event(ws);
  await decide(attempt);
  ws.send(JSON.stringify(await grant()));
  const paired = event(ws);
  await decide(current);
  assert.equal((await event(phone)).type, "ready");
  assert.deepEqual(await paired, { type: "paired", nickname: "กล้องหน้าเวที" });
});
test("a signed lockout prevents pairing even with a valid QR", async (t) => {
  const { receive, publish } = await setup(t);
  const { ws, grant, decide } = await receive();
  ws.send(JSON.stringify(await grant()));
  const { key } = await event(ws);
  const sender = await publish(key);
  const rejected = once(sender, "close");
  await decide(await event(ws), 0, "locked");
  assert.equal((await rejected)[0], 4429);
});
