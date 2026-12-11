// Runs one AI feature for one workspace and period — the same steps for every
// feature (Template Method). Its storage, lock, settings, usage and gateway are
// passed in (ports), so tests run it entirely in memory; lib/ai/index.ts wires
// the KV-backed versions.
//
//   settings.enabled? ──no──► "disabled"
//   lock (feature, org, period) ──taken──► "busy"
//   stored artifact and not forced ──► "cached"
//   input = gather()            (deterministic facts)
//   skip?  ──yes──► fallback output, status "skipped"
//   budget left? model call ──ok──► check() ──► status "ok"
//                          └fail─► fallback output, status "fallback" (+ error code)
//   save artifact, record usage, release lock

import { createHash } from "node:crypto";
import { DEFAULT_MODEL, type TokenUsage } from "@/lib/ai/models";
import { AiError, type LlmGateway } from "@/lib/ai/gateway/types";
import type { AiSettings } from "@/lib/ai/settings";
import type { AiFeature, Artifact, Job } from "@/lib/ai/feature";

export interface ArtifactRepo {
  get(orgId: string, feature: string, periodKey: string): Promise<Artifact | null>;
  save(artifact: Artifact): Promise<void>;
}
export interface SettingsRepo {
  get(orgId: string): Promise<AiSettings>;
}
export interface UsageRepo {
  monthCostUsd(orgId: string, now: number): Promise<number>;
  record(orgId: string, feature: string, model: string, usage: TokenUsage, costUsd: number, now: number): Promise<void>;
}
export interface LockPort {
  acquire(key: string, ttlMs: number): Promise<string | null>; // token, or null if held
  release(key: string, token: string): Promise<void>;
}

export type RunnerDeps = {
  gateway: LlmGateway;
  artifacts: ArtifactRepo;
  settings: SettingsRepo;
  usage: UsageRepo;
  locks: LockPort;
  now: () => number;
  newId: () => string;
};

export type RunOutcome =
  | { status: "ok" | "fallback" | "skipped" | "cached"; artifact: Artifact }
  | { status: "disabled" | "busy" | "unknown_feature" };

// Long enough for a slow model call (the SDK's 120s timeout plus retries are
// bounded by the platform's function limit anyway).
const LOCK_TTL_MS = 5 * 60 * 1000;

export function inputHash(input: unknown): string {
  return createHash("sha256").update(JSON.stringify(input) ?? "").digest("hex");
}

export class FeatureRunner {
  constructor(
    private readonly deps: RunnerDeps,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private readonly features: ReadonlyMap<string, AiFeature<any, any>>
  ) {}

  async run(job: Job, opts: { force?: boolean } = {}): Promise<RunOutcome> {
    const feature = this.features.get(job.feature);
    if (!feature) return { status: "unknown_feature" };

    const { deps } = this;
    const settings = await deps.settings.get(job.orgId);
    if (!settings.enabled) return { status: "disabled" };

    const lockKey = `${job.orgId}:${job.feature}:${job.period.key}`;
    const token = await deps.locks.acquire(lockKey, LOCK_TTL_MS);
    if (!token) return { status: "busy" };

    try {
      if (!opts.force) {
        const existing = await deps.artifacts.get(job.orgId, job.feature, job.period.key);
        if (existing) return { status: "cached", artifact: existing };
      }

      const started = deps.now();
      const input = await feature.gather(job);
      const base = {
        id: deps.newId(),
        feature: job.feature,
        orgId: job.orgId,
        period: job.period,
        promptVersion: feature.promptVersion,
        inputHash: inputHash(input),
        trigger: job.trigger,
        ...(job.requestedBy ? { requestedBy: job.requestedBy } : {}),
      };

      let artifact: Artifact;
      const skipReason = feature.shouldSkip?.(input) ?? null;
      if (skipReason) {
        artifact = { ...base, status: "skipped", skipReason, output: feature.fallback(input, "skipped"), createdAt: deps.now(), durationMs: deps.now() - started };
      } else {
        try {
          const spent = await deps.usage.monthCostUsd(job.orgId, deps.now());
          if (spent >= settings.monthlyBudgetUsd) {
            throw new AiError("budget", `Monthly AI budget of $${settings.monthlyBudgetUsd} is used up ($${spent.toFixed(2)} spent).`);
          }
          const { system, prompt } = feature.buildPrompt(input);
          const result = await deps.gateway.generate({
            feature: job.feature,
            orgId: job.orgId,
            system,
            prompt,
            schema: feature.schema,
            model: { ...DEFAULT_MODEL, ...feature.model },
            ...(feature.sample ? { sample: () => feature.sample!(input) } : {}),
          });
          await deps.usage.record(job.orgId, job.feature, result.model, result.usage, result.costUsd, deps.now());
          const output = feature.check ? feature.check(input, result.data) : result.data;
          artifact = {
            ...base,
            status: "ok",
            output,
            model: result.model,
            usage: result.usage,
            costUsd: result.costUsd,
            fellBack: result.fellBack,
            createdAt: deps.now(),
            durationMs: deps.now() - started,
          };
        } catch (err) {
          const error =
            err instanceof AiError
              ? { code: err.code, message: err.message }
              : { code: "provider_error" as const, message: err instanceof Error ? err.message : String(err) };
          if (!(err instanceof AiError)) console.error(`[ai] ${job.feature} failed for ${job.orgId}:`, err);
          artifact = {
            ...base,
            status: "fallback",
            output: feature.fallback(input, error.code),
            error,
            createdAt: deps.now(),
            durationMs: deps.now() - started,
          };
        }
      }

      await deps.artifacts.save(artifact);
      return { status: artifact.status, artifact };
    } finally {
      await deps.locks.release(lockKey, token);
    }
  }
}
