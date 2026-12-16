import { afterEach, expect, it, vi } from "vitest";
import { checkRoomPin } from "@/lib/room-pin-check.server";
import { cameraPinProof } from "@/lib/camera-lease";
import { deriveRoomPin, sameSecret } from "@/lib/room-pin";

const db = vi.hoisted(() => ({
  state: { failed_attempts: 0, locked_until: null as string | null },
  readError: false,
  audit: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (name: string) => {
      if (name === "audit_log") return { insert: db.audit };
      if (name !== "room_secrets") throw new Error("Unexpected table");
      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: db.state, error: db.readError }) }),
        }),
        upsert: async (next: typeof db.state) => {
          db.state = next;
          return { error: null };
        },
        update: (next: typeof db.state) => ({
          eq: async () => {
            db.state = next;
            return { error: null };
          },
        }),
      };
    },
  },
}));
const room = { id: "demo", signaling_key: "first" };
const time = 1_800_000_000_000;
afterEach(() => {
  vi.unstubAllEnvs();
  db.readError = false;
  db.state = { failed_attempts: 0, locked_until: null };
  vi.clearAllMocks();
});

it("validates the same six digits as room entry, counts camera failures against the room and rejects old proofs", async () => {
  vi.stubEnv("ROOM_PIN_SECRET", "room-test");
  const pin = await deriveRoomPin("room-test", room.id, room.signaling_key);
  const proof = await cameraPinProof("test", "challenge", "first", pin);
  const check = (nonce: string) => async (expected: string) =>
    sameSecret(proof, await cameraPinProof("test", "challenge", nonce, expected));
  expect(await checkRoomPin(room, check("first"), time)).toBe("approved");
  db.state.failed_attempts = 4;
  expect(await checkRoomPin(room, check("different"), time)).toBe("locked");
  expect(db.audit).toHaveBeenCalledOnce();
  expect(await checkRoomPin(room, check("first"), time + 1000)).toBe("locked");
  expect(await checkRoomPin(room, check("first"), time + 301000)).toBe("approved");
  expect(
    await checkRoomPin({ ...room, signaling_key: "reopened" }, check("first"), time + 302000),
  ).toBe("wrong");
  expect(db.state.failed_attempts).toEqual(1);
  expect(await checkRoomPin(room, check("first"), time + 303000)).toBe("approved");
  expect(db.state.failed_attempts).toEqual(0);
});

it("fails closed when the server cannot read the room lockout", async () => {
  vi.stubEnv("ROOM_PIN_SECRET", "room-test");
  db.readError = true;
  const matches = vi.fn(() => true);
  await expect(checkRoomPin(room, matches, time)).rejects.toThrow();
  expect(matches).not.toHaveBeenCalled();
});
