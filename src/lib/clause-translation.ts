import { languageLabel, parseGlossary } from "./gemini-live";

export type ClauseRequest = {
  text: string;
  source: string;
  target: string;
  glossary: string;
  /** The previous one or two clauses, sent as context only. */
  context: string[];
  /** True when this clause continues a sentence already shown. */
  continues: boolean;
  endsSentence: boolean;
};

const POSITION: Record<string, string> = {
  "true:false":
    "This phrase is in the MIDDLE of a sentence: start lowercase, no final period, no polite ending particle.",
  "true:true":
    "This phrase CONTINUES and ENDS a sentence: start lowercase, end the sentence normally.",
  "false:false":
    "This phrase STARTS a sentence that is not finished yet: no final period, no polite ending particle.",
  "false:true": "This phrase is a complete sentence.",
};

/** Prompt for one clause (playbook §5.3): position hints + glossary; context is never re-translated. */
export function clausePrompt(req: ClauseRequest): { system: string; user: string } {
  const pairs = parseGlossary(req.glossary).filter(([a, b]) => a && b);
  const system = [
    `You translate live speech from ${languageLabel(req.source)} (${req.source}) into ${languageLabel(req.target)} (${req.target}).`,
    "Output only the translation of the new phrase. Never answer, explain, summarize or add quotes.",
    POSITION[`${req.continues}:${req.endsSentence}`],
    pairs.length
      ? `GLOSSARY (must use exactly):\n${pairs.map(([a, b]) => `| ${a} | ${b} |`).join("\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  const user = [
    req.context.length ? `[Previous context — DO NOT translate]: ${req.context.join(" ")}` : "",
    `[Translate ONLY this new phrase]: ${req.text}`,
  ]
    .filter(Boolean)
    .join("\n");
  return { system, user };
}

const CONTINUATION_WORDS = new Set([
  "The",
  "A",
  "An",
  "And",
  "But",
  "Or",
  "So",
  "We",
  "It",
  "This",
  "That",
  "To",
  "In",
  "Of",
  "For",
  "With",
  "On",
  "At",
]);

/** Deterministic cleanup, because the model does not always follow position hints. */
export function tidyClause(
  out: string,
  req: Pick<ClauseRequest, "continues" | "endsSentence">,
): string {
  let text = out
    .trim()
    .replace(/^\[?Translate[^\]]*\]:\s*/i, "")
    .replace(/^["“](.*)["”]$/s, "$1")
    .trim();
  if (!req.endsSentence && /[^.]\.$/.test(text)) text = text.slice(0, -1);
  if (!req.endsSentence) text = text.replace(/\s*(?:ครับ|ค่ะ)$/, "");
  if (req.continues) {
    const first = text.split(/\s+/, 1)[0] ?? "";
    if (CONTINUATION_WORDS.has(first)) text = first.toLowerCase() + text.slice(first.length);
  }
  return text;
}

/**
 * Runs translations in parallel but delivers them in the order they were
 * started; a reset drops everything still in flight (language change, stop).
 */
export class InOrderPublisher<T> {
  private tail: Promise<void> = Promise.resolve();
  private epoch = 0;
  constructor(private readonly publish: (value: T) => void) {}

  add(work: Promise<T | null>) {
    const epoch = this.epoch;
    // Attach immediately, even while an earlier clause is still in flight.
    const result = work.catch(() => null);
    this.tail = this.tail.then(async () => {
      const value = await result;
      if (value !== null && epoch === this.epoch) this.publish(value);
    });
    return this.tail;
  }

  reset() {
    this.epoch++;
    this.tail = Promise.resolve();
  }
}

// One deadline per request (including transport), measured from dispatch, never queue position.
export const CLAUSE_DEADLINE_MS = 8000;
export async function requestClause<T>(
  run: AbortSignal,
  request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  run.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  run.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, CLAUSE_DEADLINE_MS);
  const cancelled = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(new Error("หมดเวลารอคำแปล")), {
      once: true,
    });
  });
  try {
    return await Promise.race([request(controller.signal), cancelled]);
  } finally {
    clearTimeout(timer);
    run.removeEventListener("abort", abort);
  }
}

/**
 * Broadcast-style rolling window: keeps words anchored until the window overflows, then advances
 * by a clean sentence/line chunk instead of shifting a few words left on every incoming phrase.
 */
export function rollingLine(previous: string[], next: string, maxChars = 140): string[] {
  const lines = [...previous, next];
  if (lines.join(" ").length <= maxChars) return lines;
  // Prefer dropping up through the earliest sentence end so the remaining text starts cleanly.
  const targetChars = Math.max(40, Math.floor(maxChars * 0.62));
  while (lines.length > 1 && lines.join(" ").length > maxChars) {
    lines.shift();
    if (
      lines.length > 1 &&
      lines.join(" ").length > targetChars &&
      /[.?!。？！]$/.test(lines[0] ?? "")
    ) {
      lines.shift();
    }
  }
  return lines;
}
