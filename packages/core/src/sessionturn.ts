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
import type { SessionHub, TranscriptEntry } from "./session.ts";
import type { Store } from "./store.ts";
import { counter } from "./counter.ts";
import { computeDayKey } from "./day.ts";
import { getOrCreateChat } from "./settings.ts";
import { daySummaryFacts, formatDaySummaryFallback } from "./daysummary.ts";
import { createSobriAgent } from "./agent.ts";
import { createSobriTools } from "./tools.ts";
import { buildInstructionsForChat } from "./characterprompt.ts";
import { buildTurnContext, buildTurnPolicy } from "./turnpolicy.ts";
import { buildTurnMemoryInjection } from "./turninjection.ts";
import {
  createAskWithOptions,
  REMINDER_DEFAULT_OPTIONS,
  type AskWithOptionsRequest,
} from "./askwithoptions.ts";
import type { MastraModelConfig } from "@mastra/core/llm";

/** Pull cached/prompt token counts when a provider reports them (T77.4). */
export function cachedPromptTokensFromUsage(usage: unknown): number | null {
  if (usage === null || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  for (const key of [
    "cachedInputTokens",
    "cacheReadInputTokens",
    "cached_tokens",
  ] as const) {
    const v = u[key];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  const details = u["promptTokensDetails"];
  if (details !== null && typeof details === "object") {
    const cached = (details as Record<string, unknown>)["cachedTokens"];
    if (typeof cached === "number" && Number.isFinite(cached)) return cached;
  }
  return null;
}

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
 *
 * T79 — when that extraction lands, agent-minted option ids must not
 * write Check-ins. Telegram's button branch already gates on the
 * registered Reminder message (`ReminderMessageRegistry` + callback
 * `messageId`); do not widen that path to "any sober/slip id". See
 * `.scratch/phase1-gaps/issues/04-agent-option-id-collision.md`.
 */
export type TurnResult = {
  readonly text: string;
  readonly askWithOptions?: AskWithOptionsRequest;
};

/** Minimal shape `runTurn` needs from an agent — a real Mastra `Agent.generate()` satisfies this structurally. */
export type SessionTurnAgent = {
  generate(text: string): Promise<TurnResult>;
};

/**
 * T73.2 — the one capability a turn body needs to fill the Session
 * transcript buffer. See
 * .scratch/phase1-gaps/issues/02-session-transcript-buffer.md.
 *
 * Narrow on purpose: {@link SessionHub} satisfies it structurally, so the
 * lock-free {@link runTurnHeld} can record without being handed a hub it
 * must not call `runTurn` on (the absence of a hub there is the
 * type-level signal that it does not lock, T72).
 */
export type TranscriptRecorder = {
  appendTranscript(chatId: string, entry: TranscriptEntry): void;
};

export type RunTurnDeps = {
  readonly hub: SessionHub;
  readonly createAgent: (event: SessionTurnEvent) => SessionTurnAgent;
  /**
   * T73.2 — where this turn's lines are recorded. Optional: a caller that
   * does not care about transcripts behaves exactly as before. `hub`
   * already satisfies the shape, but it is passed explicitly so a caller
   * can record somewhere else.
   */
  readonly recorder?: TranscriptRecorder;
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
export function runTurn(
  deps: RunTurnDeps,
  event: SessionTurnEvent,
): Promise<TurnResult> {
  return deps.hub.runTurn(event.chatId, () =>
    runTurnHeld(deps.createAgent, event, deps.recorder),
  );
}

/**
 * T72 — the turn body itself, with **no** hub and **no** lock: the caller
 * is responsible for holding this chat's mutex before calling it. See
 * .scratch/phase1-gaps/issues/01-free-text-turn-wiring.md.
 *
 * This exists because the Telegram inbound path already holds the
 * per-chat mutex (`packages/telegram/src/inbound.ts:88` wraps the turn in
 * `sessionHub.runTurn`), and a nested {@link SessionHub.runTurn} for the
 * same chat deadlocks — the outer call has already set the chat's queue
 * to its own completion, so the inner call waits on a promise that only
 * settles after it returns. A caller that does *not* already hold the
 * lock must use {@link runTurn} instead.
 *
 * T73.2 — this body, not {@link runTurn}, is where the Session transcript
 * is written: since T72 member messages reach the model through
 * {@link createMessageTurnRunner} → here, never through `runTurn`, so
 * recording one level up would capture only the two scheduler wakes and
 * miss every line a person actually said. `recorder` is optional and its
 * absence changes nothing. See
 * .scratch/phase1-gaps/issues/02-session-transcript-buffer.md.
 */
export async function runTurnHeld(
  createAgent: (event: SessionTurnEvent) => SessionTurnAgent,
  event: SessionTurnEvent,
  recorder?: TranscriptRecorder,
): Promise<TurnResult> {
  recordInbound(recorder, event);
  const agent = createAgent(event);
  const result = await agent.generate(event.text);
  recordReply(recorder, event, result.text);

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

/**
 * T73.2 — record the line that woke this turn.
 *
 * Only member-driven kinds are recorded. A `reminder` / `deadline` wake's
 * "input" is core's own instruction string
 * ({@link buildReminderTurnInput} / {@link buildSummaryTurnInput}) — nobody
 * said it, and the memory writer that consumes this window (Phase 2) would
 * read it as a member telling Sobri to write a Reminder. The wake is not
 * lost from the transcript: the Reminder / Summary text Sobri actually
 * posts is recorded as Sobri's own line, so the wake and the answers to
 * it still read as one conversation (T73.4).
 */
function recordInbound(
  recorder: TranscriptRecorder | undefined,
  event: SessionTurnEvent,
): void {
  if (!recorder) return;
  if (event.kind !== "message" && event.kind !== "callback") return;
  recorder.appendTranscript(event.chatId, {
    role: "member",
    ...(event.memberId === undefined ? {} : { memberId: event.memberId }),
    text: event.text,
    at: Date.now(),
  });
}

/**
 * T73.2 — record Sobri's reply, unless the turn produced no text: a blank
 * reply is the "stay quiet" signal (T72's silence policy), and an empty
 * line in the window would tell the memory writer Sobri spoke when Sobri
 * chose not to. Faces come in both genders, so the prose here stays
 * neutral — same rule the writer's own output follows.
 */
function recordReply(
  recorder: TranscriptRecorder | undefined,
  event: SessionTurnEvent,
  text: string,
): void {
  if (!recorder) return;
  if (text.trim() === "") return;
  recorder.appendTranscript(event.chatId, {
    role: "sobri",
    text,
    at: Date.now(),
  });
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
  const createAgent = createProductionAgentFactory({
    ...deps,
    // T64.3 — hub already owns the ring; default the reader from it.
    readTranscript:
      deps.readTranscript ?? ((chatId) => deps.hub.readTranscript(chatId)),
  });
  return (wake) =>
    runTurn(
      // T73.2 — the hub doubles as the recorder so the Summary lands in
      // the same window as the replies to it.
      { hub: deps.hub, createAgent, recorder: deps.hub },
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
  const createAgent = createProductionAgentFactory({
    ...deps,
    readTranscript:
      deps.readTranscript ?? ((chatId) => deps.hub.readTranscript(chatId)),
  });
  return (wake) =>
    runTurn(
      // T73.2 — same buffer as the member turns that answer this Reminder
      // (T73.4), so the exchange reads as one conversation.
      { hub: deps.hub, createAgent, recorder: deps.hub },
      {
        kind: "reminder",
        chatId: wake.chatId,
        text: buildReminderTurnInput(wake.dayKey),
      },
    );
}

/**
 * T72 — the turn input for a member-driven turn: whatever was actually
 * said (or the label behind a tapped button), passed through as-is. See
 * .scratch/phase1-gaps/issues/01-free-text-turn-wiring.md.
 */
/**
 * T72 — deps for {@link createMessageTurnRunner}. `createAgent` is the
 * same test seam {@link RunTurnDeps} carries and for the same reason
 * (T52.5): without it, the only way to exercise this runner is a live
 * model, so the lock-free wiring it exists to guarantee cannot be
 * regression-tested. Production omits it and gets
 * {@link createProductionAgentFactory}.
 */
export type MessageTurnRunnerDeps = ProductionAgentFactoryDeps & {
  readonly createAgent?: (event: SessionTurnEvent) => SessionTurnAgent;
  /**
   * T73.2 — where this runner's lines are recorded. Still **not** a `hub`
   * in disguise: {@link TranscriptRecorder} carries no `runTurn`, so
   * accepting one cannot reintroduce the nested-lock deadlock T72 removed.
   * Optional; absent means nothing is recorded.
   */
  readonly recorder?: TranscriptRecorder;
};

export type MessageTurnEvent = {
  readonly chatId: string;
  readonly memberId?: string;
  readonly text: string;
  /**
   * Always "message", and optional because that is the default. Button
   * taps do not run a model turn — the adapter answers them from core
   * verbs directly — so there is no callback kind here.
   */
  readonly kind?: Extract<SessionTurnKind, "message">;
};

/**
 * T72 — the free-text / button Session turn, ready for a channel
 * adapter's inbound path to call. Core owns the whole turn (which agent,
 * which policy, what comes back); the adapter is left with "post this".
 *
 * Unlike {@link ReminderTurnRunnerDeps}, these deps carry **no** `hub` —
 * that absence is the type-level signal that this runner does not lock.
 * It calls {@link runTurnHeld}, so its caller (the inbound path, which is
 * already inside `sessionHub.runTurn` for this chat) keeps holding the
 * mutex; re-entering the hub here would deadlock. See
 * .scratch/phase1-gaps/issues/01-free-text-turn-wiring.md.
 */
export function createMessageTurnRunner(
  deps: MessageTurnRunnerDeps,
): (event: MessageTurnEvent) => Promise<TurnResult> {
  const createAgent = deps.createAgent ?? createProductionAgentFactory(deps);
  return (event) =>
    runTurnHeld(
      createAgent,
      {
        kind: event.kind ?? "message",
        chatId: event.chatId,
        ...(event.memberId === undefined ? {} : { memberId: event.memberId }),
        text: event.text,
      },
      deps.recorder,
    );
}

export type ProductionAgentFactoryDeps = {
  readonly store: Store;
  readonly model: MastraModelConfig;
  /**
   * T64.3 — Session history reader (T73 ring). Optional: absent means
   * no history block is injected (empty-memory shape for that slice).
   */
  readonly readTranscript?: (
    chatId: string,
  ) => readonly TranscriptEntry[];
};

/**
 * T52.1/T52.4 — the real wiring: T61 active-Character instructions +
 * core T24 tools. T53 layers the turn policy and this turn's tool-call
 * context on top of the Character block — in that order, so face voice
 * never reads as permission to skip the conflict rule.
 *
 * T64 — memory slices land between policy and turn-context ids (prefix
 * cache: least-volatile first).
 */
export function createProductionAgentFactory(
  deps: ProductionAgentFactoryDeps,
): (event: SessionTurnEvent) => SessionTurnAgent {
  return (event) => {
    const agent = createSobriAgent({
      model: deps.model,
      instructions: buildTurnInstructions(deps.store, event, new Date(), {
        transcript: deps.readTranscript?.(event.chatId),
      }),
      tools: createSobriTools(deps.store, {
        kind: event.kind ?? "message",
        chatId: event.chatId,
      }),
    });
    // Thin wrapper: pass through Mastra result; emit cached-token counter
    // when the provider reports it (T77.4). Structural SessionTurnAgent.
    return {
      async generate(text: string) {
        const result = await agent.generate(text);
        const usage = (result as { usage?: unknown }).usage;
        const cached = cachedPromptTokensFromUsage(usage);
        if (cached !== null) {
          counter("memory.injection.usage", {
            chatId: event.chatId,
            kind: event.kind ?? "message",
            cached_prompt_tokens: cached,
          });
        }
        return result;
      },
    };
  };
}

export type BuildTurnInstructionsOptions = {
  readonly transcript?: readonly TranscriptEntry[];
};

/**
 * T53.1/T56.3/T64 — Character → policy → memory slices → turn context.
 * `now` is injectable so a test can pin the Day key the context states.
 */
export function buildTurnInstructions(
  store: Store,
  event: SessionTurnEvent,
  now: Date = new Date(),
  options: BuildTurnInstructionsOptions = {},
): string {
  const settings = getOrCreateChat(store, event.chatId);
  const todayKey = computeDayKey(settings, now);
  const memoryBlocks = buildTurnMemoryInjection({
    store,
    chatId: event.chatId,
    memberId: event.memberId,
    todayKey,
    kind: event.kind,
    transcript: options.transcript,
    turnText: event.text,
  });
  const instructions = [
    buildInstructionsForChat(store, event.chatId),
    ...buildTurnPolicy(event.kind),
    ...memoryBlocks,
    buildTurnContext({
      chatId: event.chatId,
      memberId: event.memberId,
      todayKey,
      timezone: settings.timezone,
    }),
  ].join("\n\n");
  // T77.4 — total prompt size + memory contribution (chars only).
  counter("memory.injection", {
    chatId: event.chatId,
    kind: event.kind,
    prompt_chars: instructions.length,
    memory_chars: memoryBlocks.reduce((s, b) => s + b.length, 0),
    slice_count: memoryBlocks.length,
  });
  return instructions;
}
