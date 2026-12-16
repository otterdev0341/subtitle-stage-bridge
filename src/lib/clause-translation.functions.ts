import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { assertLiveSession } from "./time-wallet.functions";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { clausePrompt, tidyClause } from "./clause-translation";

/**
 * Fastest text models first. gemini-2.0-flash-lite was shut down on 2026-06-01 and 2.5 models
 * only answer keys that used them recently, so current Flash-Lite models lead.
 * GEMINI_CLAUSE_MODEL (server env) can put another model first without a deploy of code.
 */
export const CLAUSE_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
];
/** Models this key cannot use (not found / no access), skipped for the rest of the process. */
const gone = new Set<string>();

export function clauseModels(override = process.env["GEMINI_CLAUSE_MODEL"]): string[] {
  const first = override?.trim();
  return first ? [first, ...CLAUSE_MODELS.filter((m) => m !== first)] : CLAUSE_MODELS;
}

/** Gemini 3+ takes thinkingLevel; 2.5 takes thinkingBudget. Sending the wrong one is a 400. */
export function thinkingConfig(model: string) {
  if (/^gemini-2\.5/.test(model)) return { thinkingBudget: 0 };
  if (/^gemini-[3-9]/.test(model)) return { thinkingLevel: "minimal" };
  return undefined;
}

const LANG = z.string().regex(/^[a-z]{2,3}$/);

/** Translates one live clause on the server so GEMINI_API_KEY never reaches the browser. */
export const translateClause = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      text: z.string().min(1).max(600),
      source: LANG,
      target: LANG,
      glossary: z.string().max(8000),
      context: z.array(z.string().max(600)).max(2),
      continues: z.boolean(),
      endsSentence: z.boolean(),
      liveSessionId: z.string().uuid().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertLiveSession(data.liveSessionId, context.userId);
    const key = process.env["GEMINI_API_KEY"];
    if (!key) throw new Error("ยังไม่ได้ตั้งค่าคีย์แปลภาษาบนเซิร์ฟเวอร์");
    const { system, user } = clausePrompt(data);
    const started = Date.now();
    // All fallbacks share one budget, with time left for the browser round trip.
    const deadline = started + 6000;
    const failures: string[] = [];
    // Never lock ourselves out for good: if every model was marked unusable, try them all again.
    if (clauseModels().every((m) => gone.has(m))) gone.clear();
    for (const model of clauseModels()) {
      if (gone.has(model)) continue;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          signal: AbortSignal.timeout(Math.min(remaining, 3000)),
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 250,
              thinkingConfig: thinkingConfig(model),
            },
          }),
        },
      ).catch((e: unknown) => {
        failures.push(`${model}: ${e instanceof Error ? e.name : "network"}`);
        return null;
      });
      if (!res) continue;
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 300);
        console.error("Clause translation rejected", model, res.status, detail);
        failures.push(`${model}: HTTP ${res.status}`);
        // Not found, retired or not enabled for this key: stop trying it.
        if (res.status === 404 || (res.status === 403 && !/API key/i.test(detail))) gone.add(model);
        if (res.status === 400 && /not (found|supported)/i.test(detail)) gone.add(model);
        if (res.status === 429) throw new Error("ระบบแปลถูกจำกัดการใช้งานชั่วคราว");
        if (res.status === 401 || /API key/i.test(detail))
          throw new Error("คีย์แปลภาษาบนเซิร์ฟเวอร์ใช้ไม่ได้ (GEMINI_API_KEY)");
        continue;
      }
      const body = (await res.json().catch(() => null)) as null | {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      const text = tidyClause(raw, data);
      if (text) return { text, model, ms: Date.now() - started };
      failures.push(`${model}: empty`);
    }
    console.error("Clause translation failed on every model", failures);
    throw new Error(
      failures.length
        ? `แปลวลีนี้ไม่สำเร็จ (${failures.join(", ")})`
        : "แปลวลีนี้ไม่สำเร็จ: ไม่มีโมเดลแปลที่ใช้ได้",
    );
  });
