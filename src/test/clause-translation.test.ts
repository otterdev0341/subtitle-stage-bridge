import { describe, expect, it, vi } from "vitest";
import {
  ClauseCommitter,
  HARD_SETTLE_MS,
  LONG_RUN_CHARS,
  SETTLE_MS,
  UNSPACED_HOLDBACK,
} from "@/lib/clause-commit";
import { resolveDirection } from "@/lib/flex-direction";
import {
  CLAUSE_DEADLINE_MS,
  requestClause,
  InOrderPublisher,
  clausePrompt,
  rollingLine,
  tidyClause,
} from "@/lib/clause-translation";

describe("clause committer", () => {
  it("commits at sentence punctuation without waiting for the turn to end", () => {
    const c = new ClauseCommitter();
    expect(c.push("Today we will talk", 0)).toEqual([]);
    const out = c.push(" about AI. Next we", 400);
    expect(out).toEqual([
      { text: "Today we will talk about AI.", waitedMs: 400, endsSentence: true },
    ]);
  });

  it("commits at a comma only once the clause has enough context", () => {
    const c = new ClauseCommitter();
    expect(c.push("Yes, ", 0)).toEqual([]);
    expect(c.push("and the second part, then", 100).map((x) => x.text)).toEqual([
      "Yes, and the second part,",
    ]);
  });

  it("treats Thai polite endings as the end of a sentence, but not inside other words", () => {
    const c = new ClauseCommitter();
    const out = c.push("วันนี้เราจะมาพูดถึงเรื่อง AI ครับ ต่อไป", 0);
    expect(out).toEqual([{ text: "วันนี้เราจะมาพูดถึงเรื่อง AI ครับ", waitedMs: 0, endsSentence: true }]);
    const c2 = new ClauseCommitter();
    expect(c2.push("คะแนนของทีม", 0)).toEqual([]);
  });

  it("cuts long runs at the last space and settles idle text", () => {
    const c = new ClauseCommitter();
    const long = c.push("this is a very long run of words without any punctuation at all", 0);
    expect(long).toHaveLength(1);
    expect(long[0]!.endsSentence).toBe(false);
    expect(long[0]!.text.endsWith(" ")).toBe(false);

    const idle = new ClauseCommitter();
    idle.push("short words here and more", 0);
    expect(idle.tick(SETTLE_MS - 1)).toEqual([]);
    expect(idle.tick(SETTLE_MS).map((x) => x.text)).toEqual(["short words here and"]);
    expect(idle.tick(SETTLE_MS + HARD_SETTLE_MS).map((x) => x.text)).toEqual(["more"]);
  });

  it("flushes the rest as a finished sentence when the speaker's turn ends", () => {
    const c = new ClauseCommitter();
    c.push("thank you", 0);
    expect(c.flush(50)).toEqual([{ text: "thank you", waitedMs: 50, endsSentence: true }]);
    expect(c.flush(60)).toEqual([]);
  });

  it("never splits a long unspaced Thai run inside its last characters", () => {
    const c = new ClauseCommitter();
    const len = LONG_RUN_CHARS + 4;
    const text = "ก".repeat(len);
    const out = c.push(text, 0);
    expect(out[0]!.text.length).toBeLessThanOrEqual(len - UNSPACED_HOLDBACK);
    expect(out[0]!.text.length).toBeGreaterThanOrEqual(LONG_RUN_CHARS - 6);
  });

  it("cuts long Thai sentences at a clean word boundary instead of mid-word", () => {
    const c = new ClauseCommitter();
    const sentence = "วันนี้เราจะมาพูดคุยกันเรื่องการพัฒนาเทคโนโลยีปัญญาประดิษฐ์สำหรับงานนำเสนอสดบนเวที";
    const out = c.push(sentence, 0);
    expect(out).toHaveLength(1);
    // The cut must stay within the safe holdback and keep whole words intact.
    expect(out[0]!.text.length).toBeLessThanOrEqual(sentence.length - UNSPACED_HOLDBACK);
    expect(sentence.startsWith(out[0]!.text)).toBe(true);
  });
});

describe("flex direction", () => {
  const pair = { source: "th", target: "en" };
  it("follows the language heard in each clause", () => {
    expect(resolveDirection("วันนี้อากาศดีมาก", pair, null)).toEqual(pair);
    expect(resolveDirection("Let me show you the demo", pair, null)).toEqual({
      source: "en",
      target: "th",
    });
  });
  it("keeps the current direction for short or ambiguous clauses", () => {
    const flipped = { source: "en", target: "th" };
    expect(resolveDirection("OK", pair, flipped)).toBe(flipped);
    expect(resolveDirection("ครับ", pair, flipped)).toBe(flipped);
    expect(resolveDirection("12345 678", pair, flipped)).toBe(flipped);
  });
  it("does not flip between two languages that share a script", () => {
    const enVi = { source: "en", target: "vi" };
    expect(resolveDirection("Xin chào các bạn", enVi, null)).toBe(enVi);
  });
});

describe("clause prompt and tidy", () => {
  const base = {
    source: "th",
    target: "en",
    glossary: "บอทน้อย = Botnoi",
    context: [] as string[],
  };
  it("sends context separately and injects the glossary", () => {
    const p = clausePrompt({
      ...base,
      text: "ใหม่",
      context: ["ก่อน"],
      continues: true,
      endsSentence: false,
    });
    expect(p.user).toContain("[Previous context — DO NOT translate]: ก่อน");
    expect(p.user).toContain("[Translate ONLY this new phrase]: ใหม่");
    expect(p.system).toContain("| บอทน้อย | Botnoi |");
    expect(p.system).toContain("MIDDLE of a sentence");
  });
  it("removes a stray period and capital inside a sentence, and keeps them at the end", () => {
    expect(tidyClause("The demo.", { continues: true, endsSentence: false })).toBe("the demo");
    expect(tidyClause("The demo.", { continues: false, endsSentence: true })).toBe("The demo.");
    expect(tidyClause("Wait...", { continues: false, endsSentence: false })).toBe("Wait...");
    expect(tidyClause("ระบบใหม่ ครับ", { continues: false, endsSentence: false })).toBe("ระบบใหม่");
  });
});

describe("in-order publishing", () => {
  it("shows clause 1 before clause 2 even when clause 2 is translated first", async () => {
    const shown: string[] = [];
    const pub = new InOrderPublisher<string>((v) => shown.push(v));
    let first!: (v: string) => void;
    pub.add(new Promise<string>((r) => (first = r)));
    const done = pub.add(Promise.resolve("two"));
    await Promise.resolve();
    expect(shown).toEqual([]);
    first("one");
    await done;
    expect(shown).toEqual(["one", "two"]);
  });
  it("drops failed and stale results", async () => {
    const shown: string[] = [];
    const pub = new InOrderPublisher<string>((v) => shown.push(v));
    void pub.add(Promise.reject(new Error("x")));
    const stale = pub.add(Promise.resolve("old"));
    pub.reset();
    await stale;
    await pub.add(Promise.resolve("new"));
    expect(shown).toEqual(["new"]);
  });
  it("keeps only the newest clauses on screen", () => {
    expect(rollingLine(["a".repeat(100)], "b".repeat(50))).toEqual(["b".repeat(50)]);
    expect(rollingLine(["short"], "next")).toEqual(["short", "next"]);
  });
});

it("bounds a stalled clause and ignores its late result without delaying the next run", async () => {
  vi.useFakeTimers();
  try {
    const shown: string[] = [];
    const pub = new InOrderPublisher<string>((value) => shown.push(value));
    const run = new AbortController();
    let finish!: (result: string) => void;
    const slow = requestClause(
      run.signal,
      () => new Promise<string>((resolve) => (finish = resolve)),
    );
    void pub.add(slow);
    const done = pub.add(Promise.resolve("second"));
    await vi.advanceTimersByTimeAsync(CLAUSE_DEADLINE_MS);
    await done;
    finish("late");
    expect(shown).toEqual(["second"]);
    void pub.add(new Promise(() => {}));
    pub.reset();
    await pub.add(Promise.resolve("new"));
    expect(shown).toEqual(["second", "new"]);
  } finally {
    vi.useRealTimers();
  }
});

it("commits a stable phrase while the speaker continues without a pause", () => {
  const c = new ClauseCommitter();
  c.push("Today we will", 0);
  c.push(" talk about", 900);
  c.push(" climate", 1700);
  expect(c.tick(HARD_SETTLE_MS)).toEqual([
    { text: "Today we will talk about", waitedMs: HARD_SETTLE_MS, endsSentence: false },
  ]);
  expect(c.flush(1900)[0]?.text).toBe("climate");
});
