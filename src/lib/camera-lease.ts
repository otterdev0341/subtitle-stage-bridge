// Only the relay and application server hold this secret. The director forwards
// a one-use proof of the PIN, never the digits or a reusable guest grant.
async function mac(secret: string, input: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode(input));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function cameraPinProof(secret: string, challenge: string, nonce: string, pin: string) {
  return mac(secret, JSON.stringify(["camera-pin-v1", challenge, nonce, pin]));
}

export type CameraAdmission = { nonce: string; result: "approved" | "wrong" | "locked" };

export async function signCameraLease(
  secret: string,
  challenge: string,
  roomId: string,
  session: string,
  deck: string,
  delay: number,
  now: number,
  admission?: CameraAdmission,
) {
  const scope = await mac(secret, JSON.stringify(["camera-scope-v1", roomId, session, deck]));
  const roomScope = await mac(secret, JSON.stringify(["camera-room-v1", roomId, session]));
  const body = JSON.stringify({
    challenge,
    scope,
    roomScope,
    delay,
    expires: now + 12000,
    admission,
  });
  return { body, signature: await mac(secret, "camera-lease-v2:" + body) };
}
