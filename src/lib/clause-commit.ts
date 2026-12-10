/**
 * Turns an append-only live transcript into short "clauses" that are stable
 * enough to translate now, instead of waiting for the speaker to finish a
 * sentence (realtime translation playbook §4).
 */
export type Clause = {
  text: string;
  /** How long the first character of this clause waited before commit. */
  waitedMs: number;
  /** True when the clause closes a sentence (final, end punctuation or a Thai ending particle). */
  endsSentence: boolean;
};

export const MIN_COMMIT_CHARS = 10;
export const LONG_RUN_CHARS = 36;
export const SETTLE_MS = 900;
export const HARD_SETTLE_MS = 1800;
/** Scripts without spaces (Thai, CJK): never cut inside the last few characters. */
export const UNSPACED_HOLDBACK = 3;

const SENTENCE_END = /[.?!。？！]/;
const CLAUSE_BREAK = /[,;:，、；：]/;
const THAI_ENDING = /(?:นะครับ|นะคะ|ครับ|ค่ะ|คะ)/g;
const UNSPACED = /[฀-๿぀-ヿ㐀-鿿]/;

export class ClauseCommitter {
  private pending = "";
  private since = 0;
  private changedAt = 0;

  /** Appends a new transcript chunk and returns any clauses ready to translate. */
  push(chunk: string, now: number): Clause[] {
    if (!chunk) return [];
    if (!this.pending.trim()) {
      this.pending = "";
      this.since = now;
    }
    this.pending += chunk;
    this.changedAt = now;
    return this.cut(now);
  }

  /** Call regularly (~every 200 ms); commits text that stopped changing. */
  tick(now: number): Clause[] {
    if (!this.pending.trim()) return [];
    const idle = now - this.changedAt;
    if (idle >= HARD_SETTLE_MS) return this.take(this.pending.length, now, false);
    if (idle >= SETTLE_MS) {
      const at = this.lastSpace(this.pending.length);
      if (at >= MIN_COMMIT_CHARS) return this.take(at, now, false);
    }
    return [];
  }

  /** The speaker finished a turn: commit everything as the end of a sentence. */
  flush(now: number): Clause[] {
    if (!this.pending.trim()) {
      this.pending = "";
      return [];
    }
    return this.take(this.pending.length, now, true);
  }

  reset() {
    this.pending = "";
  }

  private cut(now: number): Clause[] {
    const out: Clause[] = [];
    for (let guard = 0; guard < 20; guard++) {
      const point = this.nextCut();
      if (!point) break;
      out.push(...this.take(point.at, now, point.ends));
    }
    return out;
  }

  private nextCut(): { at: number; ends: boolean } | null {
    const text = this.pending;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (
        SENTENCE_END.test(ch) &&
        !/\d/.test(text[i + 1] ?? "") &&
        text.slice(0, i + 1).trim().length >= 2
      )
        return { at: i + 1, ends: true };
      if (CLAUSE_BREAK.test(ch) && !/\d/.test(text[i + 1] ?? "") && i + 1 >= MIN_COMMIT_CHARS)
        return { at: i + 1, ends: false };
    }
    THAI_ENDING.lastIndex = 0;
    for (let m = THAI_ENDING.exec(text); m; m = THAI_ENDING.exec(text)) {
      const end = m.index + m[0].length;
      // "นะครับ" also contains "ครับ": only cut when the particle is complete.
      const next = text[end] ?? "";
      if (next && /[฀-๿]/.test(next) && !/\s/.test(next)) continue;
      if (end >= 2) return { at: end, ends: true };
    }
    if (text.length > LONG_RUN_CHARS) {
      const at = this.lastSpace(text.length);
      if (at >= MIN_COMMIT_CHARS) return { at, ends: false };
      if (UNSPACED.test(text)) return { at: text.length - UNSPACED_HOLDBACK, ends: false };
    }
    return null;
  }

  private lastSpace(limit: number): number {
    const at = this.pending.lastIndexOf(" ", limit - 1);
    return at > 0 ? at : -1;
  }

  private take(at: number, now: number, ends: boolean): Clause[] {
    const text = this.pending.slice(0, at).trim();
    this.pending = this.pending.slice(at);
    const waitedMs = now - this.since;
    this.since = now;
    return text ? [{ text, waitedMs, endsSentence: ends }] : [];
  }
}
