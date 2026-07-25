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
import { daySummaryFacts, formatDaySummaryFallback } from "./daysummary.ts";
import { createSobriAgent } from "./agent.ts";
import { createSobriTools } from "./tools.ts";
import { buildInstructionsForChat } from "./characterprompt.ts";
import { buildTurnContext, buildTurnPolicy } from "./turnpolicy.ts";
import {
  createAskWithOptions,
  REMINDER_DEFAULT_OPTIONS,
  type AskWithOptionsRequest,
} from "./askwithoptions.ts";
import type { MastraModelConfig } from "@mastra/core/llm";

/**
 * What woke this turn. The two scheduler wakes are named separately
 * (T56/T57) rather than sharing one `"scheduler"` kind: a Reminder turn
 * and a Day Summary turn get different policy blocks, and a Reminder turn
 * additionally carries a closed choice out (see {@link runTurn}).
 */
export type SessionTurnKind = "message" | "callback" | "reminder" | "deadline";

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
 * T52.4 — adapter-facing turn result shape: what to post, plus the closed
 * choice to render with it (Telegram turns it into an inline keyboard).
 *
 * `askWithOptions` is an {@link AskWithOptionsRequest} — the **outbound**
 * question. T52 typed it as `AskWithOptionsResult` (the inbound answer to
 * a tap), which no adapter could have rendered; corrected in T56, where a
 * Reminder turn has to carry real options out.
 *
 * Still open from T52.4: {@link createProductionAgentFactory}'s wiring
 * doesn't yet extract an `askWithOptions` a live model built via the
 * `askWithOptions` tool — that needs a real model to verify Mastra's
 * tool-result shape against. {@link runTurn} guarantees the Reminder
 * default regardless (T56.2), so the Reminder path does not depend on it.
 */
export type TurnResult = {
  readonly text: string;
  readonly askWithOptions?: AskWithOptionsRequest;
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
 *
 * T56.1/T56.2 — one exception, and it is chrome rather than ledger fact:
 * a `reminder` turn always comes back with a closed choice. If the agent
 * supplied none, the core default labels are attached, so a Reminder can
 * never reach the chat as a question with no way to answer it.
 */
export async function runTurn(
  deps: RunTurnDeps,
  event: SessionTurnEvent,
): Promise<TurnResult> {
  const result = await deps.hub.runTurn(event.chatId, () => {
    const agent = deps.createAgent(event);
    return agent.generate(event.text);
  });

  if (result.askWithOptions !== undefined) {
    // Re-validate through core T22 rather than trusting the shape: an
    // agent-built request is an object literal as far as TypeScript is
    // concerned, so the caption max is only actually enforced here
    // (`askwithoptions.ts` says as much). Throws CaptionTooLongError,
    // which a caller handles the same way as any other failed turn.
    return {
      ...result,
      askWithOptions: createAskWithOptions(result.askWithOptions.options, {
        allowSkip: result.askWithOptions.allowSkip,
        allowReject: result.askWithOptions.allowReject,
      }),
    };
  }
  if (event.kind !== "reminder") {
    return result;
  }
  return { ...result, askWithOptions: reminderDefaultOptions() };
}

/** T56.2 — the Reminder's default closed choice: Красавчик / Оступился, validated through core T22. */
export function reminderDefaultOptions(): AskWithOptionsRequest {
  return createAskWithOptions(REMINDER_DEFAULT_OPTIONS);
}

/**
 * T56.1 — voiceless Reminder text, for the one case a channel has nothing
 * else to post: the agent turn itself failed (model error, or an
 * over-long custom label rejected by core T22). Missing a Reminder
 * entirely is worse for the rhythm than a plain one. Not a normal path —
 * `MODEL_ID` is required to boot the bot — and deliberately in core, since
 * after T56 the adapter owns no Reminder copy at all, fallback included.
 */
export const REMINDER_FALLBACK_TEXT = "Как прошёл день? Отметимся.";

export function reminderFallbackTurn(): TurnResult {
  return {
    text: REMINDER_FALLBACK_TEXT,
    askWithOptions: reminderDefaultOptions(),
  };
}

/**
 * T56.1 — the turn input for a Reminder wake. A scheduler wake has no
 * member speech to pass in, so the "user turn" is this instruction; it
 * lives in core because the adapter owns no Reminder wording at all.
 */
export function buildReminderTurnInput(dayKey: string): string {
  return `Сработало Напоминание за День ${dayKey}. Напиши короткое Напоминание в чат своим голосом.`;
}

/** The scheduler wake fields a Reminder or Summary turn needs — `WakeIntent` (core T21) satisfies it structurally. */
export type ReminderWake = {
  readonly chatId: string;
  readonly dayKey: string;
};

export type ReminderTurnRunnerDeps = ProductionAgentFactoryDeps & {
  readonly hub: SessionHub;
};

/**
 * T57.1 — the turn input for a Deadline wake. Names the Day so the agent
 * has a `dayKey` to pass to `daySummaryFacts`, and says where the facts
 * come from; the Summary's actual constraints are policy, not input.
 */
export function buildSummaryTurnInput(dayKey: string): string {
  return `День ${dayKey} закрыт на Дедлайне. Сводка за этот День — сначала возьми факты инструментом daySummaryFacts.`;
}

/** T57 — plain factual Summary for a failed Summary turn; see {@link formatDaySummaryFallback}. */
export function daySummaryFallbackTurn(
  store: Store,
  chatId: string,
  dayKey: string,
): TurnResult {
  return { text: formatDaySummaryFallback(daySummaryFacts(store, chatId, dayKey)) };
}

/** T57.1 — the Day Summary Session turn, ready for a scheduler loop to call. Core owns the turn; the adapter posts it. */
export function createSummaryTurnRunner(
  deps: ReminderTurnRunnerDeps,
): (wake: ReminderWake) => Promise<TurnResult> {
  const createAgent = createProductionAgentFactory(deps);
  return (wake) =>
    runTurn(
      { hub: deps.hub, createAgent },
      {
        kind: "deadline",
        chatId: wake.chatId,
        text: buildSummaryTurnInput(wake.dayKey),
      },
    );
}

/**
 * T56.1 — the Reminder Session turn, ready for a scheduler loop to call.
 * Core owns the whole turn (which agent, which policy, what the wake's
 * input says, which options come back); the channel adapter is left with
 * "post this", which is the only part that is I/O — architecture.md's
 * "adapters own I/O only".
 */
export function createReminderTurnRunner(
  deps: ReminderTurnRunnerDeps,
): (wake: ReminderWake) => Promise<TurnResult> {
  const createAgent = createProductionAgentFactory(deps);
  return (wake) =>
    runTurn(
      { hub: deps.hub, createAgent },
      {
        kind: "reminder",
        chatId: wake.chatId,
        text: buildReminderTurnInput(wake.dayKey),
      },
    );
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
 * T53.1/T56.3 — Character block + this kind's turn policy + turn context,
 * in that order. `now` is injectable so a test can pin the Day key the
 * context states.
 */
export function buildTurnInstructions(
  store: Store,
  event: SessionTurnEvent,
  now: Date = new Date(),
): string {
  const settings = getOrCreateChat(store, event.chatId);
  return [
    buildInstructionsForChat(store, event.chatId),
    ...buildTurnPolicy(event.kind),
    buildTurnContext({
      chatId: event.chatId,
      memberId: event.memberId,
      todayKey: computeDayKey(settings, now),
      timezone: settings.timezone,
    }),
  ].join("\n\n");
}
