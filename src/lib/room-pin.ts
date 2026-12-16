/**
 * Guest access for rooms that do not require login.
 *
 * The PIN is derived from the room's signaling key, which the database rotates every time
 * the room opens or closes. So the PIN changes with each session and needs no storage, and
 * a guest grant signed for one session stops working as soon as the room closes.
 */

import type { RoomLinkView } from "./room-links";
import { isSourceId } from "./sources";

export const PIN_DIGITS = 6;
export const MAX_PIN_FAILURES = 5;
export const PIN_LOCK_MS = 5 * 60_000;
export const GRANT_TTL_MS = 12 * 60 * 60_000;

/** Views a guest may open. The owner-only director and present pages are never offered. */
export function isGuestView(view: RoomLinkView): boolean {
  return isSourceId(view) || view === "stage" || view === "presenter" || view === "mic";
}

async function hmac(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function deriveRoomPin(secret: string, roomId: string, signalingKey: string) {
  const mac = await hmac(secret, `room-pin:v1:${roomId}:${signalingKey}`);
  const n = ((mac[0]! << 24) | (mac[1]! << 16) | (mac[2]! << 8) | mac[3]!) >>> 0;
  return String(n % 10 ** PIN_DIGITS).padStart(PIN_DIGITS, "0");
}

export function normalizePin(input: string): string {
  return input.replace(/\D/g, "").slice(0, PIN_DIGITS);
}

/** Compares without an early exit so timing does not reveal how many leading characters matched. */
export function sameSecret(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export async function signGuestGrant(
  secret: string,
  roomId: string,
  signalingKey: string,
  now: number,
): Promise<string> {
  const exp = now + GRANT_TTL_MS;
  const mac = await hmac(secret, `room-grant:v1:${roomId}:${signalingKey}:${exp}`);
  return `${exp}.${hex(mac)}`;
}

export async function verifyGuestGrant(
  secret: string,
  roomId: string,
  signalingKey: string,
  grant: string,
  now: number,
): Promise<boolean> {
  const [expText, mac] = grant.split(".");
  const exp = Number(expText);
  if (!mac || !Number.isFinite(exp) || exp < now) return false;
  const expected = hex(await hmac(secret, `room-grant:v1:${roomId}:${signalingKey}:${exp}`));
  return sameSecret(mac, expected);
}

/** Next lockout state after a wrong PIN. */
export function afterFailure(failed: number, now: number) {
  const count = failed + 1;
  return count >= MAX_PIN_FAILURES
    ? { failed_attempts: 0, locked_until: new Date(now + PIN_LOCK_MS).toISOString() }
    : { failed_attempts: count, locked_until: null };
}

export function isLocked(lockedUntil: string | null | undefined, now: number): boolean {
  return !!lockedUntil && Date.parse(lockedUntil) > now;
}

const grantKey = (roomId: string) => `relay-guest-grant-${roomId}`;

export function readGuestGrant(roomId: string): string | null {
  try {
    return sessionStorage.getItem(grantKey(roomId));
  } catch {
    return null;
  }
}

export function storeGuestGrant(roomId: string, grant: string | null) {
  try {
    if (grant) sessionStorage.setItem(grantKey(roomId), grant);
    else sessionStorage.removeItem(grantKey(roomId));
  } catch {
    // Without storage the guest re-enters the PIN after a reload.
  }
}

// A QR authenticates the destination, never the phone. The signaling topic is
// derived separately and is only returned after the server accepts the PIN.
export async function cameraInvitation(
  secret: string,
  room: { id: string; signaling_key: string },
  deck: string,
  stamp: string = `${Date.now() + 120_000}.${crypto.randomUUID()}`,
) {
  const scope = JSON.stringify([room.id, room.signaling_key, deck, stamp]);
  const signature = hex(await hmac(secret, "camera-invite:v1:" + scope));
  const topic = hex(await hmac(secret, "camera-signal:v1:" + scope));
  return { ticket: stamp + "." + signature, topic };
}

export async function verifyCameraInvitation(
  secret: string,
  room: { id: string; signaling_key: string },
  deck: string,
  ticket: string,
  now: number,
) {
  const [expires, nonce] = ticket.split(".");
  if (!nonce || !expires || !Number.isSafeInteger(Number(expires)) || Number(expires) <= now)
    return null;
  const expected = await cameraInvitation(secret, room, deck, expires + "." + nonce);
  return sameSecret(expected.ticket, ticket) ? expected.topic : null;
}
