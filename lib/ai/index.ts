import "server-only";
import { getGateway } from "@/lib/ai/gateway";
import { FeatureRunner } from "@/lib/ai/runner";
import { artifactRepo, kvLocks, settingsRepo, usageRepo } from "@/lib/ai/stores";
import type { AiFeature } from "@/lib/ai/feature";

// The feature registry and the production runner. A feature becomes runnable
// (by cron, a "Generate now" button, or an event) by being listed here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const FEATURES: ReadonlyMap<string, AiFeature<any, any>> = new Map([
  // Phase 3 adds: ["digest.daily", dailyDigest]
]);

export function createRunner(): FeatureRunner {
  return new FeatureRunner(
    {
      gateway: getGateway(),
      artifacts: artifactRepo,
      settings: settingsRepo,
      usage: usageRepo,
      locks: kvLocks,
      now: Date.now,
      newId: () => crypto.randomUUID(),
    },
    FEATURES
  );
}
