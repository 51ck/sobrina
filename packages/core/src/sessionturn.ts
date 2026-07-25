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
import { computeDayKey } from "./day.ts";
import { getOrCreateChat } from "./settings.ts";
import { createSobriAgent } from "./agent.ts";
import { createSobriTools } from "./tools.ts";
import { buildInstructionsForChat } from "./characterprompt.ts";
import {
  buildTurnContext,
  CHECK_IN_POLICY,
  DAY_RESOLUTION_POLICY,
  TOOL_AUTHORITY_POLICY,
} from "./turnpolicy.ts";
import type { AskWithOptionsResult } from "./askwithoptions.ts";
import type { MastraModelConfig } from "@mastra/core/llm";

export type SessionTurnKind = "message" | "callback" | "scheduler";

export type SessionTurnEvent = {
  readonly kind: SessionTurnKind;
  readonly chatId: string;
  /**
   * Who's speaking, when the channel knows: T53's turn context states it
   * so tool calls can name a member. Absent means the prompt tells the
   * agent to ask who is meant rather than invent a memberId.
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

/**
 * T52.1/T52.4 — the real wiring: T61 active-Character instructions +
 * core T24 tools. T53 layers the turn policy and this turn's tool-call
 * context on top of the Character block — in that order, so face voice
 * never reads as permission to skip the conflict rule.
 */
export function createProductionAgentFactory(
  deps: ProductionAgentFactoryDeps,
): (event: SessionTurnEvent) => SessionTurnAgent {
  return (event) =>
    createSobriAgent({
      model: deps.model,
      instructions: buildTurnInstructions(deps.store, event),
      tools: createSobriTools(deps.store),
    });
}

/**
 * T53.1 — Character block + turn policy + turn context, in that order.
 * `now` is injectable so a test can pin the Day key the context states.
 */
export function buildTurnInstructions(
  store: Store,
  event: SessionTurnEvent,
  now: Date = new Date(),
): string {
  const settings = getOrCreateChat(store, event.chatId);
  return [
    buildInstructionsForChat(store, event.chatId),
    TOOL_AUTHORITY_POLICY,
    DAY_RESOLUTION_POLICY,
    CHECK_IN_POLICY,
    buildTurnContext({
      chatId: event.chatId,
      memberId: event.memberId,
      todayKey: computeDayKey(settings, now),
      timezone: settings.timezone,
    }),
  ].join("\n\n");
}
