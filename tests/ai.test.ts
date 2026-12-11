import { describe, expect, it } from "vitest";
import { z } from "zod";
import { dayPeriod, localDate, localHour, previousDay, weekPeriod, zonedMidnight } from "@/lib/ai/period";
import { DEFAULT_AI_SETTINGS, normalizeAiSettings, validateAiSettingsPatch, type AiSettings } from "@/lib/ai/settings";
import { DEFAULT_MODEL, estimateCostUsd } from "@/lib/ai/models";
import { buildParams, FALLBACK_BETA } from "@/lib/ai/gateway/request";
import { FakeGateway, OffGateway } from "@/lib/ai/gateway/fake";
import { AiError } from "@/lib/ai/gateway/types";
import { FeatureRunner, type RunnerDeps } from "@/lib/ai/runner";
import type { AiFeature, Artifact, Job } from "@/lib/ai/feature";

// ---- periods -------------------------------------------------------------------

describe("periods", () => {
  it("starts an IST day at 18:30 UTC the evening before", () => {
    expect(new Date(zonedMidnight("2026-12-10", "Asia/Kolkata")).toISOString()).toBe("2026-12-09T18:30:00.000Z");
    const p = dayPeriod("2026-12-10", "Asia/Kolkata");
    expect(p.to - p.from).toBe(24 * 3600 * 1000);
    expect(p.key).toBe("2026-12-10");
  });

  it("knows the local date and hour", () => {
    const t = Date.parse("2026-12-10T20:00:00Z"); // 01:30 on the 11th in IST
    expect(localDate(t, "Asia/Kolkata")).toBe("2026-12-11");
    expect(localHour(t, "Asia/Kolkata")).toBe(1);
    expect(localDate(t, "UTC")).toBe("2026-12-10");
  });

  it("gives yesterday in the workspace's zone", () => {
    const t = Date.parse("2026-12-11T03:30:00Z"); // 09:00 IST on the 11th
    expect(previousDay(t, "Asia/Kolkata").key).toBe("2026-12-10");
  });

  it("handles a 23-hour DST day", () => {
    const p = dayPeriod("2026-03-08", "America/New_York"); // clocks spring forward
    expect((p.to - p.from) / 3600_000).toBe(23);
  });

  it("builds ISO weeks starting Monday", () => {
    const w = weekPeriod("2026-12-10", "Asia/Kolkata"); // a Thursday
    expect(w.key).toBe("2026-W50");
    expect(localDate(w.from, "Asia/Kolkata")).toBe("2026-12-07");
    expect((w.to - w.from) / 86_400_000).toBe(7);
    expect(weekPeriod("2027-01-01", "UTC").key).toBe("2026-W53");
  });
});

// ---- settings and pricing --------------------------------------------------------

describe("AI settings", () => {
  it("defaults to off, IST, 09:00", () => {
    expect(normalizeAiSettings(null)).toEqual(DEFAULT_AI_SETTINGS);
    expect(DEFAULT_AI_SETTINGS.enabled).toBe(false);
  });

  it("reads values stored as strings", () => {
    expect(normalizeAiSettings({ enabled: "true", digestHour: "7", monthlyBudgetUsd: "2.5", timezone: "Europe/London" })).toEqual({
      enabled: true,
      digestHour: 7,
      monthlyBudgetUsd: 2.5,
      timezone: "Europe/London",
    });
    expect(normalizeAiSettings({ timezone: "Mars/Base", digestHour: 99 })).toMatchObject({ timezone: "Asia/Kolkata", digestHour: 9 });
  });

  it("validates updates", () => {
    expect(validateAiSettingsPatch({ enabled: true, digestHour: 8 })).toEqual({ enabled: true, digestHour: 8 });
    expect(validateAiSettingsPatch({ enabled: "yes" })).toMatchObject({ error: expect.any(String) });
    expect(validateAiSettingsPatch({ timezone: "Nope/Nope" })).toMatchObject({ error: /time zone/ });
    expect(validateAiSettingsPatch({ digestHour: 24 })).toMatchObject({ error: /0–23/ });
    expect(validateAiSettingsPatch({ monthlyBudgetUsd: -1 })).toMatchObject({ error: /budget/ });
    expect(validateAiSettingsPatch({ monthlyBudgetUsd: 12.345 })).toEqual({ monthlyBudgetUsd: 12.35 });
  });

  it("estimates cost from list prices", () => {
    expect(estimateCostUsd("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 100_000 })).toBeCloseTo(6);
    expect(estimateCostUsd("some-new-model", { inputTokens: 1_000_000, outputTokens: 0 })).toBe(5);
  });
});

// ---- the Claude request ----------------------------------------------------------

const Out = z.object({ headline: z.string() });

describe("buildParams", () => {
  const base = { feature: "t", orgId: "o", system: "sys", prompt: "facts", schema: Out };

  it("uses Opus 5.5 at medium effort, structured output, and default refusal fallbacks", () => {
    const p = buildParams({ ...base, model: DEFAULT_MODEL });
    expect(p).toMatchObject({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      system: "sys",
      messages: [{ role: "user", content: "facts" }],
      betas: [FALLBACK_BETA],
      fallbacks: "default",
    });
    expect(p.output_config.effort).toBe("medium");
    expect(p.output_config.format).toMatchObject({ type: "json_schema" });
    expect("thinking" in p).toBe(false); // Opus 5.5: thinking is always on; never send "disabled"
  });

  it("leaves fallbacks off for models without them", () => {
    const p = buildParams({ ...base, model: { ...DEFAULT_MODEL, model: "claude-haiku-5-5" } });
    expect("fallbacks" in p).toBe(false);
    expect("betas" in p).toBe(false);
  });
});

// ---- gateways --------------------------------------------------------------------

describe("FakeGateway / OffGateway", () => {
  const req = { feature: "t", orgId: "o", system: "s", prompt: "p", schema: Out, model: DEFAULT_MODEL };

  it("returns the sample, validated", async () => {
    const r = await new FakeGateway().generate({ ...req, sample: () => ({ headline: "hi" }) });
    expect(r.data).toEqual({ headline: "hi" });
    expect(r.costUsd).toBe(0);
  });

  it("rejects output that doesn't match the schema", async () => {
    await expect(new FakeGateway(() => ({ nope: 1 })).generate(req)).rejects.toMatchObject({ code: "invalid_output" });
  });

  it("is unavailable without a sample, and the off gateway always is", async () => {
    await expect(new FakeGateway().generate(req)).rejects.toMatchObject({ code: "unavailable" });
    await expect(new OffGateway("no key").generate()).rejects.toMatchObject({ code: "unavailable", message: "no key" });
  });
});

// ---- the runner -------------------------------------------------------------------

type In = { events: number };
type O = { headline: string };

const feature: AiFeature<In, O> = {
  id: "test.feature",
  title: "Test",
  promptVersion: 3,
  schema: Out,
  async gather(job) {
    return { events: job.orgId === "quiet" ? 0 : 5 };
  },
  shouldSkip: (input) => (input.events === 0 ? "nothing happened" : null),
  buildPrompt: (input) => ({ system: "Summarise.", prompt: `events: ${input.events}` }),
  check: (_input, out) => ({ headline: out.headline.trim() }),
  fallback: (input, reason) => ({ headline: `${input.events} events (${reason})` }),
  sample: () => ({ headline: "  A busy day  " }),
};

function setup(opts: { settings?: Partial<AiSettings>; gateway?: RunnerDeps["gateway"]; spent?: number } = {}) {
  const store = new Map<string, Artifact>();
  const usage: { costUsd: number; calls: number } = { costUsd: opts.spent ?? 0, calls: 0 };
  const held = new Set<string>();
  let clock = 1_000;
  const deps: RunnerDeps = {
    gateway: opts.gateway ?? new FakeGateway(),
    artifacts: {
      get: async (o, f, k) => store.get(`${o}|${f}|${k}`) ?? null,
      save: async (a) => void store.set(`${a.orgId}|${a.feature}|${a.period.key}`, a),
    },
    settings: { get: async () => ({ ...DEFAULT_AI_SETTINGS, enabled: true, ...opts.settings }) },
    usage: {
      monthCostUsd: async () => usage.costUsd,
      record: async (_o, _f, _m, _u, cost) => {
        usage.costUsd += cost;
        usage.calls++;
      },
    },
    locks: {
      acquire: async (key) => (held.has(key) ? null : (held.add(key), "tok")),
      release: async (key) => void held.delete(key),
    },
    now: () => (clock += 10),
    newId: () => "id1",
  };
  const runner = new FeatureRunner(deps, new Map([[feature.id, feature]]));
  return { runner, store, usage, held, deps };
}

const job = (orgId = "acme"): Job => ({
  feature: "test.feature",
  orgId,
  period: dayPeriod("2026-12-10", "Asia/Kolkata"),
  trigger: "manual",
  requestedBy: "u1",
});

describe("FeatureRunner", () => {
  it("runs the model, applies check(), stores the artifact, records usage", async () => {
    const { runner, store, usage, held } = setup();
    const r = await runner.run(job());
    expect(r.status).toBe("ok");
    if (!("artifact" in r)) throw new Error("expected artifact");
    expect(r.artifact).toMatchObject({
      status: "ok",
      output: { headline: "A busy day" },
      model: "fake:claude-opus-5-5",
      promptVersion: 3,
      trigger: "manual",
      requestedBy: "u1",
    });
    expect(r.artifact.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(store.size).toBe(1);
    expect(usage.calls).toBe(1);
    expect(held.size).toBe(0); // lock released
  });

  it("returns the stored artifact next time unless forced", async () => {
    const { runner, usage } = setup();
    await runner.run(job());
    expect((await runner.run(job())).status).toBe("cached");
    expect(usage.calls).toBe(1);
    expect((await runner.run(job(), { force: true })).status).toBe("ok");
    expect(usage.calls).toBe(2);
  });

  it("does nothing when AI is off for the workspace", async () => {
    const { runner, store } = setup({ settings: { enabled: false } });
    expect(await runner.run(job())).toEqual({ status: "disabled" });
    expect(store.size).toBe(0);
  });

  it("skips the model when there's nothing to say", async () => {
    const gateway = new FakeGateway();
    const { runner } = setup({ gateway });
    const r = await runner.run(job("quiet"));
    expect(r).toMatchObject({ status: "skipped", artifact: { skipReason: "nothing happened", output: { headline: "0 events (skipped)" } } });
    expect(gateway.calls).toHaveLength(0);
  });

  it("falls back when the model is unavailable, refuses or errors", async () => {
    for (const [gateway, code] of [
      [new OffGateway("no key"), "unavailable"],
      [new FakeGateway(() => new AiError("refused", "declined")), "refused"],
      [new FakeGateway(() => new Error("boom")), "provider_error"],
      [new FakeGateway(() => ({ wrong: true })), "invalid_output"],
    ] as const) {
      const { runner } = setup({ gateway });
      const r = await runner.run(job());
      expect(r).toMatchObject({ status: "fallback", artifact: { error: { code }, output: { headline: `5 events (${code})` } } });
    }
  });

  it("falls back without calling the model once the monthly budget is spent", async () => {
    const gateway = new FakeGateway();
    const { runner } = setup({ gateway, spent: 10, settings: { monthlyBudgetUsd: 10 } });
    const r = await runner.run(job());
    expect(r).toMatchObject({ status: "fallback", artifact: { error: { code: "budget" } } });
    expect(gateway.calls).toHaveLength(0);
  });

  it("refuses to run the same job twice at once", async () => {
    const { runner, held } = setup();
    held.add("acme:test.feature:2026-12-10");
    expect(await runner.run(job())).toEqual({ status: "busy" });
  });

  it("releases the lock even when gather() throws", async () => {
    const { held, deps } = setup();
    const broken: AiFeature<In, O> = {
      ...feature,
      gather: async () => {
        throw new Error("db down");
      },
    };
    await expect(new FeatureRunner(deps, new Map([[feature.id, broken]])).run(job())).rejects.toThrow("db down");
    expect(held.size).toBe(0);
  });

  it("reports unknown features", async () => {
    const { runner } = setup();
    expect(await runner.run({ ...job(), feature: "nope" })).toEqual({ status: "unknown_feature" });
  });
});
