// The contract every AI feature implements (digest, EOD → ticket sync, ...).
// A feature only says *what* to compute and ask; the runner (lib/ai/runner.ts)
// owns *how*: settings, locking, caching, budget, the model call, fallback,
// storage. Pure types — no KV, no SDK.

import type { z } from "zod";
import type { Period } from "@/lib/ai/period";
import type { ModelConfig, TokenUsage } from "@/lib/ai/models";
import type { AiErrorCode } from "@/lib/ai/gateway/types";

export type Trigger = "schedule" | "manual" | "event";

export type Job = {
  feature: string; // AiFeature.id
  orgId: string;
  period: Period;
  trigger: Trigger;
  requestedBy?: string; // userId, for manual runs
};

export interface AiFeature<Input, Output> {
  id: string; // e.g. "digest.daily"; also part of storage keys
  title: string;
  promptVersion: number; // bump when the prompt changes, so outputs can be compared
  schema: z.ZodType<Output>; // the model's answer must match this
  model?: Partial<ModelConfig>; // overrides DEFAULT_MODEL

  // Deterministic facts from the workspace's data. No model involved.
  gather(job: Job): Promise<Input>;
  // A reason to skip the model call entirely (e.g. "nothing happened"), or null.
  shouldSkip?(input: Input): string | null;
  buildPrompt(input: Input): { system: string; prompt: string };
  // Post-check the model's answer against the facts (e.g. drop ticket keys the
  // facts don't contain). Return the cleaned output.
  check?(input: Input, output: Output): Output;
  // Non-AI output from the facts alone: used when skipped, when AI is
  // unavailable / over budget, or when the model call fails.
  fallback(input: Input, reason: AiErrorCode | "skipped"): Output;
  // Example output for the fake gateway (local dev, tests).
  sample?(input: Input): Output;
}

// What the runner stores for each feature + period.
export type ArtifactStatus = "ok" | "fallback" | "skipped";

export type Artifact<Output = unknown> = {
  id: string;
  feature: string;
  orgId: string;
  period: Period;
  status: ArtifactStatus;
  output: Output;
  error?: { code: AiErrorCode; message: string };
  skipReason?: string;
  model?: string; // the model that answered (only when status is "ok")
  usage?: TokenUsage;
  costUsd?: number;
  fellBack?: boolean; // a refusal was rescued by a fallback model
  promptVersion: number;
  inputHash: string; // sha256 of the gathered input, to tell whether facts changed
  trigger: Trigger;
  requestedBy?: string;
  createdAt: number;
  durationMs: number;
};
