import "server-only";
import { kv } from "@vercel/kv";
import { aiArtifactIndexKey, aiArtifactKey, aiLockKey, aiSettingsKey, aiUsageKey } from "@/lib/kv-keys";
import { normalizeAiSettings, type AiSettings } from "@/lib/ai/settings";
import type { TokenUsage } from "@/lib/ai/models";
import type { Artifact } from "@/lib/ai/feature";
import type { ArtifactRepo, LockPort, SettingsRepo, UsageRepo } from "@/lib/ai/runner";
import { recordEvent } from "@/lib/events/log";
import type { Actor } from "@/lib/events/types";

// The KV-backed implementations of the runner's ports, plus the reads the
// pages and API need. Everything is scoped to the caller's orgId.

// ---- settings -------------------------------------------------------------------

export async function getAiSettings(orgId: string): Promise<AiSettings> {
  return normalizeAiSettings(await kv.hgetall<Record<string, unknown>>(aiSettingsKey(orgId)));
}

export async function updateAiSettings(orgId: string, patch: Partial<AiSettings>, actor: Actor): Promise<AiSettings> {
  const changed = Object.keys(patch);
  if (changed.length) {
    await kv.hset(aiSettingsKey(orgId), patch);
    await recordEvent(orgId, actor, { type: "ai.settings_changed", changes: changed, ...("enabled" in patch ? { enabled: patch.enabled } : {}) });
  }
  return getAiSettings(orgId);
}

export const settingsRepo: SettingsRepo = { get: getAiSettings };

// ---- usage ----------------------------------------------------------------------

export function monthOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7); // UTC calendar month, "2026-12"
}

export type MonthUsage = { month: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number };

export async function getMonthUsage(orgId: string, now = Date.now()): Promise<MonthUsage> {
  const month = monthOf(now);
  const h = (await kv.hgetall<Record<string, number>>(aiUsageKey(orgId, month))) ?? {};
  return {
    month,
    calls: Number(h.calls ?? 0),
    inputTokens: Number(h.inputTokens ?? 0),
    outputTokens: Number(h.outputTokens ?? 0),
    costUsd: Number(h.costMicros ?? 0) / 1_000_000,
  };
}

const USAGE_RETENTION_S = 400 * 24 * 60 * 60;

export const usageRepo: UsageRepo = {
  async monthCostUsd(orgId, now) {
    return (await getMonthUsage(orgId, now)).costUsd;
  },
  async record(orgId: string, feature: string, _model: string, usage: TokenUsage, costUsd: number, now: number) {
    const key = aiUsageKey(orgId, monthOf(now));
    const micros = Math.round(costUsd * 1_000_000);
    const pipe = kv.pipeline();
    pipe.hincrby(key, "calls", 1);
    pipe.hincrby(key, "inputTokens", usage.inputTokens);
    pipe.hincrby(key, "outputTokens", usage.outputTokens);
    pipe.hincrby(key, "costMicros", micros);
    pipe.hincrby(key, `${feature}:calls`, 1);
    pipe.hincrby(key, `${feature}:costMicros`, micros);
    pipe.expire(key, USAGE_RETENTION_S);
    await pipe.exec();
  },
};

// ---- artifacts ------------------------------------------------------------------

export const artifactRepo: ArtifactRepo = {
  async get(orgId, feature, periodKey) {
    return (await kv.get<Artifact>(aiArtifactKey(orgId, feature, periodKey))) ?? null;
  },
  async save(artifact) {
    await Promise.all([
      kv.set(aiArtifactKey(artifact.orgId, artifact.feature, artifact.period.key), artifact),
      kv.zadd(aiArtifactIndexKey(artifact.orgId, artifact.feature), { score: artifact.period.from, member: artifact.period.key }),
    ]);
  },
};

// Most recent first.
export async function listArtifacts(orgId: string, feature: string, limit = 30): Promise<Artifact[]> {
  const keys = await kv.zrange<string[]>(aiArtifactIndexKey(orgId, feature), 0, limit - 1, { rev: true });
  if (keys.length === 0) return [];
  const items = await kv.mget<(Artifact | null)[]>(...keys.map((k) => aiArtifactKey(orgId, feature, String(k))));
  return items.filter((a): a is Artifact => a !== null);
}

// ---- locks ----------------------------------------------------------------------

const RELEASE = `if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end`;

export const kvLocks: LockPort = {
  async acquire(id, ttlMs) {
    const token = crypto.randomUUID();
    const ok = await kv.set(aiLockKey(id), token, { nx: true, px: ttlMs });
    return ok === "OK" ? token : null;
  },
  async release(id, token) {
    await kv.eval(RELEASE, [aiLockKey(id)], [token]);
  },
};
