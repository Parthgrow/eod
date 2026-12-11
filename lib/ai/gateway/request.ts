// The Messages API request for one AI job. Pure, so the exact parameters are
// unit-tested without calling the API.
//  - structured output: the answer must be JSON matching the feature's zod
//    schema (betaZodOutputFormat; messages.parse validates it);
//  - effort from the feature's model config (thinking is always on for Opus 5.5);
//  - server-side refusal fallbacks ("default": Anthropic picks the fallback model
//    per refusal category), so a classifier decline is retried on another model
//    inside the same call instead of failing the job.

import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { GenerateRequest } from "@/lib/ai/gateway/types";

export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
// Server-side fallbacks exist for these; Haiku has none.
const SUPPORTS_FALLBACKS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

export function buildParams<T>(req: GenerateRequest<T>) {
  const fallbacks = SUPPORTS_FALLBACKS.has(req.model.model);
  return {
    model: req.model.model,
    max_tokens: req.model.maxTokens,
    system: req.system,
    messages: [{ role: "user" as const, content: req.prompt }],
    output_config: { effort: req.model.effort, format: betaZodOutputFormat(req.schema) },
    ...(fallbacks ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
  };
}
