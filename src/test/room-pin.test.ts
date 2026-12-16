import { describe, expect, it } from "vitest";
import {
  MAX_PIN_FAILURES,
  afterFailure,
  deriveRoomPin,
  isGuestView,
  isLocked,
  normalizePin,
  sameSecret,
  signGuestGrant,
  verifyGuestGrant,
} from "@/lib/room-pin";
import { joinInviteUrl, joinPath } from "@/lib/room-links";

const ROOM = "7d8f1f3e-2c1a-4a7e-9c55-1b2a3c4d5e6f";
const SECRET = "test-secret";

describe("room PIN", () => {
  it("is six digits, stable within a session and different after the room reopens", async () => {
    const a = await deriveRoomPin(SECRET, ROOM, "key-1");
    expect(a).toMatch(/^\d{6}$/);
    expect(await deriveRoomPin(SECRET, ROOM, "key-1")).toBe(a);
    const others = await Promise.all(
      ["key-2", "key-3", "key-4"].map((k) => deriveRoomPin(SECRET, ROOM, k)),
    );
    expect(others.some((pin) => pin !== a)).toBe(true);
  });

  it("accepts PINs typed with spaces and compares in constant shape", () => {
    expect(normalizePin(" 12 34-56 ")).toBe("123456");
    expect(sameSecret("123456", "123456")).toBe(true);
    expect(sameSecret("123456", "123457")).toBe(false);
    expect(sameSecret("12345", "123456")).toBe(false);
  });

  it("locks guest entry for five minutes after five wrong PINs", () => {
    let state = { failed_attempts: 0, locked_until: null as string | null };
    for (let i = 0; i < MAX_PIN_FAILURES - 1; i++) state = afterFailure(state.failed_attempts, 0);
    expect(state).toEqual({ failed_attempts: 4, locked_until: null });
    state = afterFailure(state.failed_attempts, 0);
    expect(state.failed_attempts).toBe(0);
    expect(isLocked(state.locked_until, 60_000)).toBe(true);
    expect(isLocked(state.locked_until, 5 * 60_000 + 1)).toBe(false);
  });
});

describe("guest grant", () => {
  it("works only for the session it was issued for and until it expires", async () => {
    const grant = await signGuestGrant(SECRET, ROOM, "key-1", 0);
    expect(await verifyGuestGrant(SECRET, ROOM, "key-1", grant, 1000)).toBe(true);
    expect(await verifyGuestGrant(SECRET, ROOM, "key-2", grant, 1000)).toBe(false);
    expect(await verifyGuestGrant("other", ROOM, "key-1", grant, 1000)).toBe(false);
    expect(await verifyGuestGrant(SECRET, ROOM, "key-1", grant, 13 * 3600_000)).toBe(false);
    const [exp, mac] = grant.split(".");
    expect(await verifyGuestGrant(SECRET, ROOM, "key-1", `${Number(exp) + 1}.${mac}`, 1000)).toBe(
      false,
    );
  });
});

it("offers guests the presenter and screen pages but never the owner pages", () => {
  expect(isGuestView("presenter")).toBe(true);
  expect(isGuestView("presentation")).toBe(true);
  expect(isGuestView("source-c")).toBe(true);
  expect(isGuestView("director")).toBe(false);
  expect(isGuestView("present")).toBe(false);
});

it("builds join links that mirror room links", () => {
  expect(joinPath(ROOM, "presenter")).toBe(`/join/${ROOM}?view=presenter`);
  expect(joinInviteUrl("https://relay.example", ROOM, "source-c")).toBe(
    `https://relay.example/join/${ROOM}?view=source&slot=C`,
  );
});
