import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { assertLiveSession } from "./time-wallet.functions";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { clausePrompt, tidyClause } from "./clause-translation";

/** Fastest text models first; a model that answers 404 is skipped for the rest of the process. */
export const CLAUSE_MODELS = ["gemini-2.5-flash-lite", "gemini-2.0-flash-lite"];
const gone = new Set<string>();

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
    for (const model of CLAUSE_MODELS) {
      if (gone.has(model)) continue;
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          signal: AbortSignal.timeout(6000),
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 250,
              thinkingConfig: model.startsWith("gemini-2.5") ? { thinkingBudget: 0 } : undefined,
            },
          }),
        },
      ).catch(() => null);
      if (!res) continue;
      if (res.status === 404) {
        gone.add(model);
        continue;
      }
      if (!res.ok) {
        console.error("Clause translation rejected", model, res.status);
        if (res.status === 429) throw new Error("ระบบแปลถูกจำกัดการใช้งานชั่วคราว");
        continue;
      }
      const body = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      const text = tidyClause(raw, data);
      if (text) return { text, model, ms: Date.now() - started };
    }
    throw new Error("แปลวลีนี้ไม่สำเร็จ");
  });
