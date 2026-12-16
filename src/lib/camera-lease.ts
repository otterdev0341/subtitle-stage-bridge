// Bind each short grant to a single receiver connection and one open room session.
// Neither the Supabase token nor the signaling key is sent to the camera server.
export async function signCameraLease(
  secret: string,
  challenge: string,
  roomId: string,
  session: string,
  deck: string,
  delay: number,
  now: number,
) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  async function mac(input: string) {
    const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode(input));
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  const scope = await mac(JSON.stringify(["camera-scope-v1", roomId, session, deck]));
  const body = JSON.stringify({ challenge, scope, delay, expires: now + 12000 });
  return { body, signature: await mac("camera-lease-v1:" + body) };
}
