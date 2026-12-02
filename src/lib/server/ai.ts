import Anthropic from "@anthropic-ai/sdk";
import { AnthropicBedrockMantle } from "@anthropic-ai/bedrock-sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { isPublicCopy } from "./siim";

// Claude, through one of two providers chosen by the environment and never mixed:
//   bedrock    Claude in Amazon Bedrock (bedrock-mantle), AWS credentials and region
//   anthropic  the Claude API, ANTHROPIC_API_KEY
// LESIONLEDGER_AI_PROVIDER picks one explicitly; otherwise an API key wins, then AWS.
// Claude never measures or classifies a lesion. It links draft sentences to
// ledger entries and words revisions; rules check every number it writes.

export type Provider = "bedrock" | "anthropic" | "none";

function awsReady(): boolean {
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
  const creds = process.env.AWS_BEARER_TOKEN_BEDROCK || process.env.AWS_ACCESS_KEY_ID || process.env.AWS_PROFILE || process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI || process.env.AWS_WEB_IDENTITY_TOKEN_FILE;
  return Boolean(region && creds);
}

export function aiProvider(): Provider {
  // The hosted copy has no sign-in, so it never calls a model, whatever credentials its host may hold.
  if (isPublicCopy()) return "none";
  const pick = process.env.LESIONLEDGER_AI_PROVIDER;
  const anthropic = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  if (pick === "bedrock") return process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION ? "bedrock" : "none";
  if (pick === "anthropic") return anthropic ? "anthropic" : "none";
  if (pick === "none") return "none";
  if (anthropic) return "anthropic";
  return awsReady() ? "bedrock" : "none";
}

export function modelId(provider: Provider = aiProvider()): string {
  if (provider === "bedrock") return process.env.LESIONLEDGER_BEDROCK_MODEL || "anthropic.claude-opus-5-5";
  return process.env.LESIONLEDGER_MODEL || "claude-opus-5-5";
}
const TIMEOUT_MS = Number(process.env.LESIONLEDGER_AI_TIMEOUT_MS ?? 90_000);

type Client = { messages: Anthropic["messages"] };
function client(provider: Provider): Client {
  if (provider === "bedrock") return new AnthropicBedrockMantle({ timeout: TIMEOUT_MS, maxRetries: 1 }) as unknown as Client;
  // The address is fixed here so a stray ANTHROPIC_BASE_URL in the shell cannot send the key elsewhere.
  return new Anthropic({ baseURL: process.env.LESIONLEDGER_ANTHROPIC_URL || "https://api.anthropic.com", timeout: TIMEOUT_MS, maxRetries: 1 });
}

export type StructuredOutcome<T> =
  | { status: "ok"; value: T; model: string; latencyMs: number }
  | { status: "unavailable" | "refused" | "invalid" | "timeout" | "error"; message: string; model: string; latencyMs: number };

export async function structuredCall<S extends z.ZodType>(schema: S, system: string, user: string, effort: "low" | "medium" | "high" = "medium", maxTokens = 16000): Promise<StructuredOutcome<z.infer<S>>> {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const provider = aiProvider();
  const model = modelId(provider);
  if (provider === "none") return { status: "unavailable", message: "No Claude model is configured on this server (Bedrock or the Claude API).", model, latencyMs: 0 };
  try {
    const response = await client(provider).messages.parse({
      model,
      max_tokens: maxTokens,
      system,
      output_config: { effort, format: zodOutputFormat(schema) },
      messages: [{ role: "user", content: user }],
    });
    if (response.stop_reason === "refusal") return { status: "refused", message: "The model declined this text.", model, latencyMs: elapsed() };
    if (response.stop_reason === "max_tokens" || !response.parsed_output) return { status: "invalid", message: "The model returned an incomplete result.", model, latencyMs: elapsed() };
    return { status: "ok", value: response.parsed_output as z.infer<S>, model: response.model, latencyMs: elapsed() };
  } catch (e) {
    if (e instanceof Anthropic.APIConnectionTimeoutError) return { status: "timeout", message: "The model did not answer in time.", model, latencyMs: elapsed() };
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return { status: "unavailable", message: "The configured credentials were rejected.", model, latencyMs: elapsed() };
    if (e instanceof Anthropic.RateLimitError) return { status: "error", message: "The model is rate limited. Try again in a minute.", model, latencyMs: elapsed() };
    if (e instanceof Anthropic.APIError) return { status: "error", message: `The model service returned an error (${e.status ?? "network"}).`, model, latencyMs: elapsed() };
    return { status: "error", message: "The model call failed unexpectedly.", model, latencyMs: elapsed() };
  }
}
