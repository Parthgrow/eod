import "server-only";
import { AnthropicGateway } from "@/lib/ai/gateway/anthropic";
import { FakeGateway, OffGateway } from "@/lib/ai/gateway/fake";
import type { LlmGateway } from "@/lib/ai/gateway/types";

// Picks the gateway for this deployment from the environment:
//   AI_ENABLED=false        → off (kill switch for the whole deployment)
//   AI_GATEWAY=fake         → fake (local dev / preview without a key)
//   ANTHROPIC_API_KEY set   → Claude
//   otherwise               → off ("no API key")
let cached: LlmGateway | null = null;

export function getGateway(): LlmGateway {
  if (cached) return cached;
  if (process.env.AI_ENABLED === "false") cached = new OffGateway("AI is switched off for this deployment.");
  else if (process.env.AI_GATEWAY === "fake") cached = new FakeGateway();
  else if (process.env.ANTHROPIC_API_KEY) cached = new AnthropicGateway();
  else cached = new OffGateway("No ANTHROPIC_API_KEY is configured.");
  return cached;
}
