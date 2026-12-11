import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { estimateCostUsd } from "@/lib/ai/models";
import { buildParams } from "@/lib/ai/gateway/request";
import { AiError, type GenerateRequest, type GenerateResult, type LlmGateway } from "@/lib/ai/gateway/types";

// Claude via the official SDK: one request per job, non-streaming (outputs are
// small). The request itself — structured output, effort, refusal fallbacks —
// is built in ./request.ts.

export class AnthropicGateway implements LlmGateway {
  readonly name = "anthropic" as const;
  private readonly client: Anthropic;

  constructor(client?: Anthropic) {
    // Reads ANTHROPIC_API_KEY. The SDK retries transient failures (2 retries).
    this.client = client ?? new Anthropic({ timeout: 120_000 });
  }

  async generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    let response;
    try {
      response = await this.client.beta.messages.parse(buildParams(req));
    } catch (err) {
      throw toAiError(err);
    }

    // A refusal means the model and every fallback declined.
    if (response.stop_reason === "refusal") {
      throw new AiError("refused", `Model declined (${response.stop_details?.category ?? "no category"}).`);
    }
    if (response.stop_reason === "max_tokens") {
      throw new AiError("invalid_output", "The answer was cut off (max_tokens).");
    }
    const parsed = response.parsed_output;
    const checked = parsed === null || parsed === undefined ? null : req.schema.safeParse(parsed);
    if (!checked || !checked.success) {
      throw new AiError("invalid_output", "The answer didn't match the expected shape.");
    }

    const usage = {
      inputTokens: response.usage.input_tokens ?? 0,
      outputTokens: response.usage.output_tokens ?? 0,
    };
    const iterations = (response.usage as { iterations?: { type?: string }[] }).iterations ?? [];
    return {
      data: checked.data,
      model: response.model,
      usage,
      costUsd: estimateCostUsd(response.model, usage),
      fellBack: iterations.some((i) => i.type === "fallback_message"),
    };
  }
}

// Most specific first; the SDK's typed errors, never message matching.
function toAiError(err: unknown): AiError {
  if (err instanceof AiError) return err;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new AiError("unavailable", "The Anthropic API key was rejected.");
  }
  if (err instanceof Anthropic.RateLimitError) return new AiError("rate_limited", "Rate limited by the model provider.");
  if (err instanceof Anthropic.BadRequestError) return new AiError("provider_error", `Bad request: ${err.message}`);
  if (err instanceof Anthropic.APIConnectionError) return new AiError("provider_error", "Couldn't reach the model provider.");
  if (err instanceof Anthropic.APIError) return new AiError("provider_error", `Model provider error ${err.status ?? ""}`.trim());
  return new AiError("provider_error", err instanceof Error ? err.message : String(err));
}
