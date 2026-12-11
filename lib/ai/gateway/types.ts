// The one interface AI features use to call a model. Implementations:
//   AnthropicGateway — the real thing (Claude, structured output, fallbacks)
//   FakeGateway      — local dev / tests: returns the feature's sample output
//   OffGateway       — no API key or AI switched off: always unavailable
// Pure types, safe to import anywhere.

import type { z } from "zod";
import type { ModelConfig, TokenUsage } from "@/lib/ai/models";

export type GenerateRequest<T> = {
  feature: string; // for logs and usage accounting
  orgId: string;
  system: string;
  prompt: string; // the user turn: the facts / material to work from
  schema: z.ZodType<T>; // the output must match this (structured output + validation)
  model: ModelConfig;
  sample?: () => T; // what FakeGateway returns for this request
};

export type GenerateResult<T> = {
  data: T;
  model: string; // the model that actually answered (a fallback may have served it)
  usage: TokenUsage;
  costUsd: number; // estimate, see lib/ai/models.ts
  fellBack: boolean; // a refusal was rescued by a fallback model
};

export interface LlmGateway {
  readonly name: "anthropic" | "fake" | "off";
  generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>>;
}

// Why a model call didn't produce output. The runner turns any of these into
// the feature's non-AI fallback output and records the code.
export type AiErrorCode =
  | "unavailable" // no API key, or AI switched off for the deployment
  | "budget" // the workspace's monthly budget is used up
  | "refused" // the model (and its fallbacks) declined
  | "invalid_output" // the answer didn't match the schema
  | "rate_limited"
  | "provider_error"; // anything else from the API / network

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string
  ) {
    super(message);
    this.name = "AiError";
  }
}
