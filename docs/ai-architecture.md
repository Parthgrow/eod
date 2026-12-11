# AI architecture

How AI features are built in this app, so every new one reuses the same parts.
The first feature is the **morning team digest** (what moved yesterday, what's
blocked, who's on what). Status: **Phases 1–2 are built** (activity events,
AI core); phases 3–4 below are the plan.

## Principles

1. **Code computes the facts; the AI writes them up.** What moved, what's
   blocked and what's stale are computed deterministically (and unit-tested).
   The model phrases and prioritises; its output is checked against the facts
   (e.g. unknown ticket keys are dropped).
2. **The AI never writes to tickets directly.** It produces artifacts (a digest,
   suggestions). Changing tickets goes through the normal stores, after a person
   approves.
3. **Every AI output is stored** with model, prompt version and token usage —
   explainable, comparable, cost-tracked.
4. **Fallback, idempotent, locked.** Re-running a job is safe; if the API is
   down, a template version of the output is produced instead.
5. **The provider lives in one place** (the gateway) behind an interface with a
   fake for tests.
6. **Per-workspace AI settings**: off by default, time / timezone, channels,
   monthly budget.

## Overall

```
 ┌──────────────────────────────── TRIGGERS ────────────────────────────────┐
 │  Vercel Cron (hourly)      UI "Generate now"           Domain event       │
 │  /api/cron/ai              /api/ai/...                 (e.g. eod.saved)   │
 └─────────────┬───────────────────────┬──────────────────────────┬──────────┘
               ▼                       ▼                          ▼
 ┌──────────────────────────── AI CORE (lib/ai/) ───────────────────────────┐
 │   Job { feature, orgId, period }  (locked, idempotent)                   │
 │   FeatureRunner — the same steps for every feature:                      │
 │     gather() → ContextBuilder → Facts (deterministic)                    │
 │     shouldSkip? → buildPrompt() → LlmGateway (structured output)         │
 │     check() → ArtifactStore.save() → DeliveryChannel(s)                  │
 │     (LLM failure → fallback(), saved as status "fallback")               │
 │   FeatureRegistry: digest.daily │ digest.weekly │ eod.sync │ ...         │
 └─────────────┬──────────────────────────────────────────┬─────────────────┘
               │ reads                                    │ calls
               ▼                                          ▼
 ┌──────────── DOMAIN ──────────────────────────┐   ┌──── LLM GATEWAY ──────┐
 │ boards / tickets / eod / org stores          │   │ model, fallbacks,      │
 │      │ every write records an event ▼        │   │ retries, cost log,     │
 │   EVENT LOG (lib/events) — Phase 1 ✅        │   │ budget, kill switch,   │
 └──────────────────────────────────────────────┘   │ fake for tests         │
                                                    └──────────┬─────────────┘
                                                               ▼
                                                        Anthropic API
```

Dependencies point one way: UI / routes / MCP → AI core → domain stores → KV.
The domain never imports the AI layer.

## Parts and patterns

| Part | Pattern | Where | Status |
|---|---|---|---|
| Event log | Observer / append-only log | `lib/events/` | ✅ Phase 1 |
| Context builder ("facts") | Builder, pure functions | `lib/ai/context/` | Phase 3 |
| `AiFeature` + `FeatureRunner` | Strategy + Template Method | `lib/ai/feature.ts`, `lib/ai/runner.ts` | ✅ Phase 2 |
| `LlmGateway` | Adapter / port, with a fake | `lib/ai/gateway/` | ✅ Phase 2 |
| Artifact store, settings, usage | Repository | `lib/ai/stores.ts` | ✅ Phase 2 |
| Scheduler + jobs | Command, locked + idempotent | `/api/cron/ai` | Phase 4 |
| Delivery | Strategy | in-app, email, Slack | Phase 3–4 |
| Feature registry | Registry / factory | `lib/ai/index.ts` (`FEATURES`, `createRunner`) | ✅ Phase 2 |

```
 «interface» AiFeature<Input, Output>
   id, promptVersion, schema (zod → structured output)
   gather(job) → Input          shouldSkip(input) → boolean
   buildPrompt(input) → Prompt  check(input, output) → Output
   fallback(input) → Output
        △
 DailyDigest │ WeeklyDigest (EOW) │ EodTicketSync │ EodDraft │ BoardFromDescription
```

## Decisions (defaults chosen 2026-12-10)

- **Model:** Claude Opus 5.5 (`claude-opus-5-5`), effort `medium` to start,
  structured output, server-side refusal fallbacks on. Per-feature model /
  effort lives in the gateway config. Rough cost for the digest: ~$0.10 per
  team per day (estimate; the gateway's usage log will tell).
- **Prompt caching / Batch API:** not used for the digest (one call per team per
  day; Batch can take hours). Revisit for interactive features.
- **Schedule:** hourly Vercel Cron; each workspace's digest runs at its local
  hour (default 09:00 Asia/Kolkata).
- **Delivery v1:** in-app (`/digest` + a card on the home page); email later.
- **Shape:** one team digest with a per-person section.
- **Privacy:** AI is **off by default** per workspace (EOD text is sent to the
  model provider when on).
- **Activity history starts at deploy** — no backfill is possible.

## Phases

| # | What | Status |
|---|---|---|
| 1 | Activity events: stores record events; ticket History tab; MCP `list_activity` | ✅ |
| 2 | AI core: gateway (+ fake), runner, registry, artifact store, AI settings page | ✅ |
| 3 | Digest: facts builder (unit-tested), `DailyDigest`, `/digest` page, "Generate now" | next |
| 4 | Cron + timezone, email, MCP `get_digest`, weekly digest for EOW | |

## How the AI core works (Phase 2)

- **Gateway** (`lib/ai/gateway/`): `getGateway()` picks one per deployment —
  `AI_ENABLED=false` → off (kill switch); `AI_GATEWAY=fake` → fake (sample
  output, no cost; for local dev and previews); `ANTHROPIC_API_KEY` set →
  Claude; otherwise off ("no API key"). The Claude request (`request.ts`): model
  and effort from `lib/ai/models.ts`, structured output via
  `betaZodOutputFormat` + `client.beta.messages.parse`, server-side refusal
  fallbacks (`server-side-fallback-2026-07-01`, `fallbacks: "default"`).
  Errors map to `AiError` codes: `unavailable`, `budget`, `refused`,
  `invalid_output`, `rate_limited`, `provider_error`.
- **Runner** (`lib/ai/runner.ts`): AI off → `disabled`; lock taken → `busy`;
  stored output and not forced → `cached`; otherwise gather → skip? →
  budget check → model → `check()` → save. Any failure → the feature's
  `fallback()` output, saved with the error code. Ports (storage, settings,
  usage, locks, gateway, clock) are injected, so `tests/ai.test.ts` runs it in
  memory.
- **Settings page** `/settings/ai` (`GET/PATCH /api/ai/settings`, permission
  `ai.manage`): on/off with a plain statement of what is sent, time zone,
  digest hour, monthly budget, this month's estimated usage, and whether the
  server has a key.

## Adding a future AI feature

| Feature | Trigger | Input | Output → where |
|---|---|---|---|
| Daily digest | cron | events + EODs + tickets | Digest → page / email |
| Weekly digest (EOW) | cron (Mon) | same, 7 days | Digest → /eow |
| EOD → ticket sync | event `eod.saved` | EOD + open tickets | Suggestion[] → inbox |
| Auto-drafted EOD | cron (evening) | my events today | Draft → EOD form |
| Stale-work radar | inside the digest | facts only | part of Digest |
| Board from description | user action | free text | board shape → `create_board` |

Each is one `AiFeature` (plus a context builder if needed); triggers, gateway,
storage, cost control and delivery are shared.
