import { AiError, type GenerateRequest, type GenerateResult, type LlmGateway } from "@/lib/ai/gateway/types";

// For tests and local development: no network, no cost. Returns the request's
// `sample()` (or whatever `respond` returns), validated against the schema
// exactly like a real answer, and reports made-up token usage.
export class FakeGateway implements LlmGateway {
  readonly name = "fake" as const;
  readonly calls: GenerateRequest<unknown>[] = [];

  constructor(private readonly respond?: (req: GenerateRequest<unknown>) => unknown) {}

  async generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    this.calls.push(req as GenerateRequest<unknown>);
    const raw = this.respond ? this.respond(req as GenerateRequest<unknown>) : req.sample?.();
    if (raw instanceof Error) throw raw;
    if (raw === undefined) throw new AiError("unavailable", `No sample output for "${req.feature}" in the fake gateway.`);
    const checked = req.schema.safeParse(raw);
    if (!checked.success) throw new AiError("invalid_output", "Fake output didn't match the schema.");
    return {
      data: checked.data,
      model: `fake:${req.model.model}`,
      usage: { inputTokens: Math.ceil((req.system.length + req.prompt.length) / 4), outputTokens: 200 },
      costUsd: 0,
      fellBack: false,
    };
  }
}

// No API key configured, or AI switched off for the whole deployment.
export class OffGateway implements LlmGateway {
  readonly name = "off" as const;
  constructor(private readonly reason: string) {}
  async generate<T>(): Promise<GenerateResult<T>> {
    throw new AiError("unavailable", this.reason);
  }
}
