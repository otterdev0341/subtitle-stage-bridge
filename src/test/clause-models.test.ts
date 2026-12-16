import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/time-wallet.functions", () => ({ assertLiveSession: async () => {} }));

const { CLAUSE_MODELS, clauseModels, thinkingConfig } =
  await import("@/lib/clause-translation.functions");

describe("clause translation models", () => {
  it("leads with current Flash-Lite models and drops the retired 2.0 model", () => {
    expect(CLAUSE_MODELS[0]).toBe("gemini-3.5-flash-lite");
    expect(CLAUSE_MODELS).not.toContain("gemini-2.0-flash-lite");
  });
  it("lets the server env put another model first", () => {
    expect(clauseModels("gemini-3.1-flash-lite")[0]).toBe("gemini-3.1-flash-lite");
    expect(clauseModels("gemini-3.1-flash-lite")).toHaveLength(CLAUSE_MODELS.length);
    expect(clauseModels("")).toEqual(CLAUSE_MODELS);
  });
  it("sends the thinking setting each model generation accepts", () => {
    expect(thinkingConfig("gemini-3.5-flash-lite")).toEqual({ thinkingLevel: "minimal" });
    expect(thinkingConfig("gemini-2.5-flash-lite")).toEqual({ thinkingBudget: 0 });
  });
});
