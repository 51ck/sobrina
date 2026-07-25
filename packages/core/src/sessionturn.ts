/**
 * Session turn loop + core T24 tools (T52). See
 * .scratch/agent/issues/03-session-turn-loop-tools.md,
 * spec/session.md, ADR 0004, tech/architecture.md (Session hub;
 * durable verbs vs agent; Mastra placement).
 *
 * `runTurn` is the **only** place `Mastra.generate()` gets invoked in
 * this repo, always behind core T20's per-chat mutex
 * ({@link SessionHub.runTurn}) — a channel adapter feeds an event in
 * and posts the returned {@link TurnResult}; it never imports Mastra
 * or calls generate itself (`@sobri/telegram` has no such import,
 * verified structurally the same way T50.5 verified `agent.ts`).
 *
 * The agent construction step is injected ({@link RunTurnDeps.createAgent})
 * rather than hardcoded to {@link createSobriAgent} here — that keeps
 * the mutex/serialization behavior fully testable with a fake agent
 * (no live model, no network), matching the ticket's own "mocked model
 * or tool-forced path" smoke allowance (T52.5). {@link
 * createProductionAgentFactory} is the real wiring: chat's active
 * Character instructions (T61) + core T24 tools, ready for a channel
 * adapter's boot entry to use.
 */
import type { SessionHub } from "./session.ts";
import type { Store } from "./store.ts";
import { createSobriAgent } from "./agent.ts";
import { createSobriTools } from "./tools.ts";
import { buildInstructionsForChat } from "./characterprompt.ts";
import type { AskWithOptionsResult } from "./askwithoptions.ts";
import type { MastraModelConfig } from "@mastra/core/llm";

export type SessionTurnKind = "message" | "callback" | "scheduler";

export type SessionTurnEvent = {
  readonly kind: SessionTurnKind;
  readonly chatId: string;
  /**
   * Captured here for a later ticket (T54 Day resolution / T55
   * conversational Check-in) to thread through to tool calls that need
   * to know who's speaking — not consumed by `runTurn` itself yet.
   */
  readonly memberId?: string;
  readonly text: string;
};

/**
 * T52.4 — adapter-facing turn result shape. The `askWithOptions` field
 * exists in the contract (populated when an agent supplies one) but
 * {@link createProductionAgentFactory}'s real wiring never sets it yet
 * — extracting one from a real `generate()` tool-call result needs a
 * live model to verify Mastra's actual tool-result shape against,
 * which wasn't available this session. Documented follow-up, not
 * guessed-at plumbing.
 */
export type TurnResult = {
  readonly text: string;
  readonly askWithOptions?: AskWithOptionsResult;
};

/** Minimal shape `runTurn` needs from an agent — a real Mastra `Agent.generate()` satisfies this structurally. */
export type SessionTurnAgent = {
  generate(text: string): Promise<TurnResult>;
};

export type RunTurnDeps = {
  readonly hub: SessionHub;
  readonly createAgent: (event: SessionTurnEvent) => SessionTurnAgent;
};

/**
 * T52.2/T52.3 — run one Session turn behind core T20's mutex
 * (`hub.runTurn`); overlapping turns for the same chat serialize,
 * different chats run independently. No status is invented here —
 * whatever the agent's tool calls produced (or didn't) is exactly
 * what's in the returned {@link TurnResult}.
 */
export async function runTurn(
  deps: RunTurnDeps,
  event: SessionTurnEvent,
): Promise<TurnResult> {
  return deps.hub.runTurn(event.chatId, () => {
    const agent = deps.createAgent(event);
    return agent.generate(event.text);
  });
}

export type ProductionAgentFactoryDeps = {
  readonly store: Store;
  readonly model: MastraModelConfig;
};

/** T52.1/T52.4 — the real wiring: T61 active-Character instructions + core T24 tools. */
export function createProductionAgentFactory(
  deps: ProductionAgentFactoryDeps,
): (event: SessionTurnEvent) => SessionTurnAgent {
  return (event) =>
    createSobriAgent({
      model: deps.model,
      instructions: buildInstructionsForChat(deps.store, event.chatId),
      tools: createSobriTools(deps.store),
    });
}
