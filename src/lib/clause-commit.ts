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

export const MIN_COMMIT_CHARS = 14;
export const LONG_RUN_CHARS = 52;
export const SETTLE_MS = 1050;
export const HARD_SETTLE_MS = 1800;
/** Scripts without spaces (Thai, CJK): never cut inside the last few characters. */
export const UNSPACED_HOLDBACK = 3;

const SENTENCE_END = /[.?!。？！]/;
const CLAUSE_BREAK = /[,;:，、；：]/;
const THAI_ENDING = /(?:นะครับ|นะคะ|ครับ|ค่ะ|คะ)/g;
const UNSPACED = /[฀-๿぀-ヿ㐀-鿿]/;

/** Finds the latest safe word boundary <= limit for unspaced scripts (Thai/CJK) via Intl.Segmenter. */
function lastWordBoundary(text: string, limit: number): number {
  const safeLimit = Math.min(text.length - UNSPACED_HOLDBACK, limit);
  if (safeLimit <= 0) return -1;
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Segmenter) {
    let best = -1;
    for (const seg of new Segmenter("th", { granularity: "word" }).segment(text)) {
      const end = seg.index + seg.segment.length;
      if (end > safeLimit) break;
      if (end >= MIN_COMMIT_CHARS) best = end;
    }
    if (best >= MIN_COMMIT_CHARS) return best;
  }
  return safeLimit;
}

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
    // A continuous stream keeps resetting changedAt. Bound the age of a
    // translatable phrase even if the speaker doesn't pause or punctuate it.
    if (now - this.since >= HARD_SETTLE_MS && this.pending.length > MIN_COMMIT_CHARS) {
      const space = this.lastSpace(this.pending.length);
      if (space >= MIN_COMMIT_CHARS) return this.take(space, now, false);
      if (UNSPACED.test(this.pending)) {
        const end = lastWordBoundary(this.pending, this.pending.length);
        if (end >= MIN_COMMIT_CHARS) return this.take(end, now, false);
      }
    }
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
      // Avoid firing tiny 1–2 word filler particles like "เอ่อ ครับ" on their own.
      if (end >= 8) return { at: end, ends: true };
    }
    if (text.length > LONG_RUN_CHARS) {
      const at = this.lastSpace(text.length);
      if (at >= MIN_COMMIT_CHARS) return { at, ends: false };
      if (UNSPACED.test(text)) {
        const wordAt = lastWordBoundary(text, text.length - UNSPACED_HOLDBACK);
        if (wordAt > 0) return { at: wordAt, ends: false };
      }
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

const UNSPACED_SCRIPT = /[฀-๿຀-໿က-႟ក-៿぀-ヿ㐀-鿿]/;

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/**
 * Turns a live transcription stream (interim hypotheses that may still change, then a final
 * text per segment) into append-only text for the ClauseCommitter, so translation can start
 * while the speaker is still talking.
 *
 * Interim text is used only up to its last word boundary (the word being spoken may still
 * change). If a later hypothesis rewrites text that was already passed on, the rewrite is
 * held until confirmed by another hypothesis or the final text.
 */
export class TranscriptFeeder {
  private fed = "";
  private revision = "";

  /** Returns the text to append after an interim hypothesis for the current segment. */
  interim(hypothesis: string): string {
    const stable = stablePart(hypothesis);
    if (stable.startsWith(this.fed)) {
      this.revision = "";
      const delta = stable.slice(this.fed.length);
      this.fed = stable;
      return delta;
    }
    // Some servers send increments instead of whole hypotheses: nothing in common means "new text".
    if (this.fed && commonPrefix(this.fed, hypothesis) < 3 && !this.fed.endsWith(hypothesis)) {
      const piece = stablePart(hypothesis);
      this.revision = "";
      this.fed += piece;
      return piece;
    }
    // A correction early in a growing hypothesis used to block every subsequent
    // interim until final. Confirm the corrected prefix twice before advancing.
    if (this.revision && stable.startsWith(this.revision) && stable.length > this.fed.length) {
      const delta = afterSameAmount(this.fed, stable);
      if (delta.trim()) {
        this.fed = stable;
        this.revision = "";
        return delta;
      }
    }
    this.revision = stable;
    return "";
  }

  /** Returns the remaining text when a segment is finalized, and starts the next segment. */
  final(text: string): string {
    let delta: string;
    if (text.startsWith(this.fed)) delta = text.slice(this.fed.length);
    else if (commonPrefix(this.fed, text) < 3 && !this.fed.includes(text)) delta = text;
    else delta = afterSameAmount(this.fed, text);
    this.reset();
    // A pause separates segments, so the next one must not glue onto this one.
    return delta && !/\s$/.test(delta) ? `${delta} ` : delta;
  }

  reset() {
    this.revision = "";
    this.fed = "";
  }
}

/**
 * After a rewrite, skip as much of the final text as was already passed on: the same number
 * of words for spaced languages, the same number of characters otherwise.
 */
function afterSameAmount(fed: string, text: string): string {
  const fedWords = fed.trim().split(/\s+/).filter(Boolean);
  if (fedWords.length > 1) {
    const words = text.trim().split(/\s+/);
    const rest = words.slice(fedWords.length).join(" ");
    return rest && /\s$/.test(text) ? rest + " " : rest;
  }
  return text.slice(fed.length);
}

/** Interim text up to the last word boundary; unspaced scripts hold back the last few characters. */
export function stablePart(text: string): string {
  const boundary = Math.max(
    text.lastIndexOf(" "),
    ...[".", ",", "?", "!", "。", "，", "？", "！", "、"].map((p) => text.lastIndexOf(p)),
  );
  if (boundary >= 0 && !UNSPACED_SCRIPT.test(text.slice(boundary + 1)))
    return text.slice(0, boundary + 1);
  if (UNSPACED_SCRIPT.test(text.slice(-1))) return text.slice(0, Math.max(0, text.length - 3));
  return boundary >= 0 ? text.slice(0, boundary + 1) : "";
}
