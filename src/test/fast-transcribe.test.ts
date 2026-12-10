import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClauseCommitter, TranscriptFeeder, stablePart } from "@/lib/clause-commit";
import { transcribeSetup } from "@/lib/gemini-live";
import { GeminiSession } from "@/lib/gemini-session";

describe("stablePart", () => {
  it("keeps spaced text up to the last finished word", () => {
    expect(stablePart("Today we will lau")).toBe("Today we will ");
    expect(stablePart("Hello, every")).toBe("Hello, ");
    expect(stablePart("Hel")).toBe("");
  });
  it("holds back the last characters of unspaced Thai", () => {
    expect(stablePart("สวัสดีครับ วันนี้เรา")).toBe("สวัสดีครับ วันนี้");
  });
});

describe("TranscriptFeeder", () => {
  it("passes on only new, stable text from growing hypotheses", () => {
    const f = new TranscriptFeeder();
    expect(f.interim("Today we")).toBe("Today ");
    expect(f.interim("Today we will lau")).toBe("we will ");
    expect(f.interim("Today we will launch the")).toBe("launch ");
    expect(f.final("Today we will launch the product.")).toBe("the product. ");
    // The next segment starts clean.
    expect(f.interim("Next we")).toBe("Next ");
  });

  it("skips a rewrite of text already passed on and adds only what is new at the end", () => {
    const f = new TranscriptFeeder();
    expect(f.interim("I want to by a ticket")).toBe("I want to by a ");
    expect(f.interim("I want to buy a ticket now")).toBe("");
    expect(f.final("I want to buy a ticket now.")).toBe("ticket now. ");
  });

  it("treats increments as appended text when the server sends pieces", () => {
    const f = new TranscriptFeeder();
    expect(f.interim("Good morning ")).toBe("Good morning ");
    expect(f.interim("everyone and ")).toBe("everyone and ");
  });

  it("feeds the clause committer so translation starts before the speaker pauses", () => {
    const f = new TranscriptFeeder();
    const c = new ClauseCommitter();
    const clauses = [
      ...c.push(f.interim("Thank you all for coming today, we have a lot"), 0),
      ...c.push(f.interim("Thank you all for coming today, we have a lot to cover"), 100),
    ];
    expect(clauses.map((x) => x.text.trim())).toContain("Thank you all for coming today,");
  });
});

it("asks the transcription model for text in both languages with glossary terms as vocabulary", () => {
  expect(
    transcribeSetup("gemini-3.5-transcribe-live", "th", "en", "บอทน้อย = Botnoi\nbad line"),
  ).toEqual({
    model: "models/gemini-3.5-transcribe-live",
    generationConfig: { responseModalities: ["TEXT"] },
    inputAudioTranscription: {
      languageCodes: ["th-TH", "en-US"],
      customVocabulary: ["บอทน้อย", "Botnoi"],
    },
  });
});

class Socket {
  static instances: Socket[] = [];
  readyState = 1;
  send = vi.fn();
  close = vi.fn();
  onopen?: () => void;
  onmessage?: (event: { data: string }) => Promise<void>;
  onclose?: (event: { code: number }) => void;
  constructor() {
    Socket.instances.push(this);
  }
}

describe("GeminiSession with a transcription setup", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Socket.instances = [];
    vi.stubGlobal("WebSocket", Object.assign(Socket, { OPEN: 1 }));
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("sends the custom setup and hands over to a new session before the server limit", async () => {
    const getToken = vi.fn().mockResolvedValue({ token: "t", model: "transcribe-model" });
    const session = new GeminiSession({
      getToken,
      prompt: () => "unused",
      onState: vi.fn(),
      onMessage: vi.fn(),
      onFatal: vi.fn(),
      setup: (model) => ({
        model: `models/${model}`,
        generationConfig: { responseModalities: ["TEXT"] },
      }),
      maxSessionMs: 9 * 60_000,
    });
    session.start();
    await vi.advanceTimersByTimeAsync(0);
    const first = Socket.instances[0]!;
    first.onopen?.();
    expect(JSON.parse(first.send.mock.calls[0]![0] as string)).toEqual({
      setup: {
        model: "models/transcribe-model",
        generationConfig: { responseModalities: ["TEXT"] },
      },
    });
    await first.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(getToken).toHaveBeenCalledTimes(2);
    expect(Socket.instances).toHaveLength(2);
    expect(first.close).toHaveBeenCalled();
    session.stop();
  });
});
