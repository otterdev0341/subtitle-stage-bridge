/**
 * Room time wallet: every credit (usage code, Enterprise allocation) and every debit
 * (live usage, reclaim) is a row in `time_ledger`. The balance is derived here so the
 * same rules run on the server (enforcement) and in tests.
 */

/** Live translation may run this far below zero before it is stopped; the overage is paid by the next credit. */
export const GRACE_SECONDS = 10 * 60;
/** A heartbeat never bills more than this, so a sleeping laptop is not charged for the gap. */
export const MAX_BEAT_SECONDS = 90;
/** A live session without a heartbeat for this long no longer authorizes translation. */
export const STALE_SESSION_MS = 2 * 60_000;

export type LedgerEntry = {
  delta_seconds: number;
  expires_at: string | null;
  created_at: string;
};

export type Balance = {
  /** Spendable seconds right now; negative while running on grace. */
  seconds: number;
  /** Earliest expiry among credits that still hold time. */
  nextExpiry: string | null;
};

const time = (iso: string | null) => (iso ? Date.parse(iso) : Infinity);

/**
 * Debits draw from the credits that were valid at the time, soonest expiry first.
 * A debit with nothing to draw from becomes debt, which the next credit pays first.
 * Unused time on an expired credit is lost; the debits it already paid stay paid.
 */
export function computeBalance(entries: readonly LedgerEntry[], now: number): Balance {
  const sorted = [...entries].sort((a, b) => time(a.created_at) - time(b.created_at));
  const credits: { left: number; expires: number; iso: string | null }[] = [];
  let debt = 0;
  for (const e of sorted) {
    const at = time(e.created_at);
    if (e.delta_seconds > 0) {
      const credit = { left: e.delta_seconds, expires: time(e.expires_at), iso: e.expires_at };
      const pay = Math.min(debt, credit.left);
      credit.left -= pay;
      debt -= pay;
      credits.push(credit);
      continue;
    }
    let need = -e.delta_seconds;
    const usable = credits
      .filter((c) => c.left > 0 && c.expires > at)
      .sort((a, b) => a.expires - b.expires);
    for (const c of usable) {
      if (need === 0) break;
      const take = Math.min(need, c.left);
      c.left -= take;
      need -= take;
    }
    debt += need;
  }
  const active = credits.filter((c) => c.left > 0 && c.expires > now);
  const seconds = active.reduce((sum, c) => sum + c.left, 0) - debt;
  const next = active.sort((a, b) => a.expires - b.expires)[0];
  return { seconds, nextExpiry: next?.iso ?? null };
}

/** A room may start live translation only with time left. */
export const canGoLive = (b: Balance) => b.seconds > 0;
/** A running session stops once the grace period is used up. */
export const mustStop = (b: Balance) => b.seconds <= -GRACE_SECONDS;

/** Seconds to bill for a heartbeat, given the previous heartbeat time. */
export function billableSeconds(lastBeat: number, now: number): number {
  return Math.max(0, Math.min(MAX_BEAT_SECONDS, Math.round((now - lastBeat) / 1000)));
}

// Codes avoid look-alike characters (0/O, 1/I/L) so they can be read aloud or typed from paper.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 12;

export function generateUsageCode(random: (n: number) => Uint8Array = randomBytes): string {
  const bytes = random(CODE_LENGTH * 2);
  let raw = "";
  // Rejection sampling keeps every character equally likely.
  const limit = 256 - (256 % CODE_ALPHABET.length);
  for (let i = 0; raw.length < CODE_LENGTH; i++) {
    const b = i < bytes.length ? bytes[i]! : random(1)[0]!;
    if (b < limit) raw += CODE_ALPHABET[b % CODE_ALPHABET.length];
  }
  return formatUsageCode(raw);
}

export function normalizeUsageCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isUsageCodeShape(input: string): boolean {
  const n = normalizeUsageCode(input);
  return n.length === CODE_LENGTH && [...n].every((c) => CODE_ALPHABET.includes(c));
}

export function formatUsageCode(input: string): string {
  return normalizeUsageCode(input).replace(/(.{4})(?=.)/g, "$1-");
}

/** Codes carry 60 bits of randomness, so a plain SHA-256 is enough to keep them out of the database. */
export async function hashUsageCode(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`usage-code:${normalizeUsageCode(input)}`),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

export function formatDuration(seconds: number): string {
  const sign = seconds < 0 ? "-" : "";
  const s = Math.abs(Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${sign}${h} ชม. ${m} นาที` : `${sign}${m} นาที`;
}
