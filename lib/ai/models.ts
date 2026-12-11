// Which model AI features use, and what it costs. One place to change a model
// or effort. Prices are USD per million tokens (Anthropic API list prices);
// they only feed the cost estimate in the usage log and the budget check.

export type ModelId = "claude-opus-5-5" | "claude-sonnet-5-5" | "claude-haiku-5-5";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export const MODEL_PRICES: Record<string, { inputPerM: number; outputPerM: number }> = {
  "claude-opus-5-5": { inputPerM: 4, outputPerM: 20 },
  "claude-sonnet-5-5": { inputPerM: 2, outputPerM: 10 },
  "claude-haiku-5-5": { inputPerM: 0.1, outputPerM: 0.5 },
  // Models a refused request can fall back to (server-side fallbacks).
  "claude-opus-5": { inputPerM: 5, outputPerM: 25 },
  "claude-opus-4-8": { inputPerM: 5, outputPerM: 25 },
};

export type ModelConfig = { model: ModelId; effort: Effort; maxTokens: number };

// Used by every feature unless the feature overrides it (AiFeature.model).
export const DEFAULT_MODEL: ModelConfig = { model: "claude-opus-5-5", effort: "medium", maxTokens: 16000 };

export type TokenUsage = { inputTokens: number; outputTokens: number };

// Estimated cost of one call. Fallback-model and cache pricing differences are
// ignored — this is a budget guard, not an invoice. Unknown models are priced
// at the highest rate listed, so the guard errs on the safe side.
export function estimateCostUsd(model: string, usage: TokenUsage): number {
  const price = MODEL_PRICES[model] ?? { inputPerM: 5, outputPerM: 25 };
  return (usage.inputTokens * price.inputPerM + usage.outputTokens * price.outputPerM) / 1_000_000;
}
