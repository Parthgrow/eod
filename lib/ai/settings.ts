// Per-workspace AI settings. Pure (no KV), so the settings page, the API and
// tests share the same rules. Stored by lib/ai/settings-store.ts.

export type AiSettings = {
  enabled: boolean; // off by default: when on, workspace data (ticket titles, EODs, names) is sent to the model provider
  timezone: string; // IANA zone the workspace's "day" is measured in
  digestHour: number; // local hour (0–23) the morning digest is prepared
  monthlyBudgetUsd: number; // estimated model spend per calendar month (UTC); past it, AI features fall back to non-AI output
};

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false,
  timezone: "Asia/Kolkata",
  digestHour: 9,
  monthlyBudgetUsd: 10,
};

export const MAX_MONTHLY_BUDGET_USD = 500;

export function isValidTimezone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// Validates a partial update. Unknown keys are ignored; bad values are errors.
export function validateAiSettingsPatch(input: Record<string, unknown>): Partial<AiSettings> | { error: string } {
  const patch: Partial<AiSettings> = {};
  if ("enabled" in input) {
    if (typeof input.enabled !== "boolean") return { error: "enabled must be true or false." };
    patch.enabled = input.enabled;
  }
  if ("timezone" in input) {
    if (typeof input.timezone !== "string" || !isValidTimezone(input.timezone)) return { error: "Unknown time zone." };
    patch.timezone = input.timezone;
  }
  if ("digestHour" in input) {
    const h = input.digestHour;
    if (typeof h !== "number" || !Number.isInteger(h) || h < 0 || h > 23) return { error: "Digest hour must be 0–23." };
    patch.digestHour = h;
  }
  if ("monthlyBudgetUsd" in input) {
    const b = input.monthlyBudgetUsd;
    if (typeof b !== "number" || !Number.isFinite(b) || b < 0 || b > MAX_MONTHLY_BUDGET_USD) {
      return { error: `Monthly budget must be between $0 and $${MAX_MONTHLY_BUDGET_USD}.` };
    }
    patch.monthlyBudgetUsd = Math.round(b * 100) / 100;
  }
  return patch;
}

// Settings as stored may be partial or come back from KV as strings; this
// always yields a complete, valid object.
export function normalizeAiSettings(raw: Record<string, unknown> | null | undefined): AiSettings {
  const s = { ...DEFAULT_AI_SETTINGS };
  if (!raw) return s;
  const bool = (v: unknown) => v === true || v === "true" || v === 1 || v === "1";
  if ("enabled" in raw) s.enabled = bool(raw.enabled);
  if (typeof raw.timezone === "string" && isValidTimezone(raw.timezone)) s.timezone = raw.timezone;
  const hour = Number(raw.digestHour);
  if (raw.digestHour !== undefined && Number.isInteger(hour) && hour >= 0 && hour <= 23) s.digestHour = hour;
  const budget = Number(raw.monthlyBudgetUsd);
  if (raw.monthlyBudgetUsd !== undefined && Number.isFinite(budget) && budget >= 0 && budget <= MAX_MONTHLY_BUDGET_USD) {
    s.monthlyBudgetUsd = budget;
  }
  return s;
}
