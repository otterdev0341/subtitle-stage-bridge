// Opt-in, emulator-only integration test. Uses the emulated camera and a loopback relay.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { cameraPinProof, signCameraLease } from "../../src/lib/camera-lease.ts";
import { cameraServer } from "./server.mjs";

const serial = process.env.ANDROID_SERIAL ?? "";
assert.match(serial, /^emulator-\d+$/, "Select a test emulator in ANDROID_SERIAL");
const adb = (...args) =>
  promisify(execFile)(
    process.env.ANDROID_HOME ? process.env.ANDROID_HOME + "/platform-tools/adb" : "adb",
    ["-s", serial, ...args],
    { timeout: 45000 },
  );
const apk = (name) =>
  fileURLToPath(new URL("../../android/app/build/outputs/apk/" + name, import.meta.url));
assert.equal((await adb("shell", "getprop", "ro.kernel.qemu")).stdout.trim(), "1");
await adb("install", "-r", "-g", apk("debug/app-debug.apk"));
await adb("install", "-r", apk("androidTest/debug/app-debug-androidTest.apk"));

const secret = randomBytes(32).toString("hex");
const origin = "https://test.invalid";
const relay = cameraServer({ secret, origins: [origin] });
relay.listen(0, "127.0.0.1");
await once(relay, "listening");
const host = "127.0.0.1:" + relay.address().port;
const port = "tcp:" + relay.address().port;
let receiver,
  renew,
  reversed = false;
try {
  await adb("reverse", "--no-rebind", port, port);
  reversed = true;
  receiver = new WebSocket("ws://" + host + "/v1/receive", { origin });
  const read = async () =>
    JSON.parse((await once(receiver, "message", { signal: AbortSignal.timeout(5000) }))[0]);
  const { challenge } = await read();
  const grant = async (admission) => {
    const lease = await signCameraLease(
      secret,
      challenge,
      "smoke",
      "session",
      "source-c",
      1,
      Date.now(),
      admission,
    );
    if (receiver.readyState === WebSocket.OPEN)
      receiver.send(JSON.stringify({ ...lease, monitor: true }));
  };
  await grant();
  renew = setInterval(grant, 4000);
  const { key } = await read();
  let checks = 0;
  let keyframes = 0,
    deltas = 0,
    stats,
    width,
    height,
    pts = -1;
  receiver.on("message", async (data, binary) => {
    if (!binary) {
      const msg = JSON.parse(data);
      if (msg.type === "pin-check") {
        const proof = await cameraPinProof(secret, challenge, msg.nonce, "012345");
        checks++;
        assert.equal(msg.proof === proof, checks === 2);
        await grant({ nonce: msg.nonce, result: msg.proof === proof ? "approved" : "wrong" });
      }
      if (msg.type === "paired") assert.equal(msg.nickname, "Stage A");
      if (msg.type === "network" && msg.fps > 0 && msg.rttMs !== null) stats = msg;
      return;
    }
    assert.equal(checks, 2);
    assert.ok(data.readUInt32BE(0) > pts);
    pts = data.readUInt32BE(0);
    if ((data[4] & 1) === 0) {
      assert.equal(data.readUIntBE(7, 3), 0x9d012a);
      keyframes++;
      width = data.readUInt16LE(10) & 0x3fff;
      height = data.readUInt16LE(12) & 0x3fff;
    } else deltas++;
  });
  const { stdout } = await adb(
    "shell",
    "am",
    "instrument",
    "-w",
    "-e",
    "invite",
    "http://" + host + "/camera#" + key,
    "app.liverelay.camera.debug.test/app.liverelay.camera.RelayInstrument",
  ).catch(() => {
    throw new Error("Camera instrumentation failed or timed out");
  });
  console.log({ width, height, keyframes, deltas, stats, checks });
  console.log(stdout.replaceAll(key, "[redacted]").slice(-650));
  assert.match(stdout, /INSTRUMENTATION_CODE: -1/);
  assert.ok(stats?.kbps > 0 && keyframes && deltas && width <= 1280 && height <= 720);
} finally {
  clearInterval(renew);
  receiver?.terminate();
  relay.shutdown();
  if (reversed) await adb("reverse", "--remove", port);
}
