/**
 * Mastra agent bootstrap (T50). See
 * .scratch/agent/issues/01-mastra-agent-bootstrap.md,
 * tech/architecture.md (Mastra placement; Models), spec/agent.md.
 *
 * Model selection is a single magic-string env var — `MODEL_ID`, e.g.
 * `"openai/gpt-4o-mini"` or `"deepseek/deepseek-chat"`. Mastra's own
 * provider registry resolves the prefix and reads that provider's own
 * API key env var (`OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, ...) itself
 * at generate time — this module never hardcodes a provider SDK or a
 * specific key name. Character instructions (T51/T61) and tools (T52)
 * layer on top via {@link CreateSobriAgentOptions}; this theme only
 * owns the bare factory + env wiring.
 *
 * No `@sobri/telegram` / Grammy import here (T50.5) — the agent lives
 * in `@sobri/core`; adapters only feed events and send results (T52).
 */
import { Agent } from "@mastra/core/agent";
import type { ToolsInput } from "@mastra/core/agent";
import type { MastraModelConfig } from "@mastra/core/llm";

/** Thrown when `MODEL_ID` is missing or blank. Provider API key itself is validated by Mastra at generate time, not here. */
export class MissingModelEnvError extends Error {
  override readonly name = "MissingModelEnvError";

  constructor() {
    super(
      'Missing required env MODEL_ID. Set it to a Mastra model id (e.g. "openai/gpt-4o-mini") and the matching provider API key (e.g. OPENAI_API_KEY) before the agent can generate.',
    );
  }
}

/** T50.2/T50.4 — read `MODEL_ID`; throws {@link MissingModelEnvError} if unset/blank. */
export function loadAgentModelId(
  env: Record<string, string | undefined>,
): string {
  const modelId = env["MODEL_ID"]?.trim();
  if (!modelId) {
    throw new MissingModelEnvError();
  }
  return modelId;
}

export type CreateSobriAgentOptions = {
  /** Magic-string model id (production) or an injected test model — never a hardcoded default. */
  readonly model: MastraModelConfig;
  /** Character instructions (T51/T61 layer this in); empty string is a valid minimal stub for this theme. */
  readonly instructions?: string;
  /** Core T24 tool register list (T52 wires this in). */
  readonly tools?: ToolsInput;
};

/** T50.3 — minimal Sobri agent factory. */
export function createSobriAgent(options: CreateSobriAgentOptions): Agent {
  return new Agent({
    id: "sobri",
    name: "Sobri",
    instructions: options.instructions ?? "",
    model: options.model,
    tools: options.tools,
  });
}
