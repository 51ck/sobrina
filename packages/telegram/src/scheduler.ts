/**
 * Scheduler loop in process (T41). See
 * .scratch/telegram/issues/12-scheduler-loop-in-process.md,
 * tech/architecture.md (Scheduler).
 *
 * Periodically calls core `tick` (T21) — core owns due-check, Day
 * lifecycle (`ensureOpenDay` / `closeDayAtDeadline`, T16), and Session
 * wake. This module only consumes the returned intents and does the
 * I/O: Reminder → {@link postReminder} (T35), Deadline → {@link
 * postDaySummary} (T40). No second due-check / rule engine here.
 *
 * T41.4 (dedup, documented choice): `scheduler.ts`'s own doc comment
 * in core notes due-check is an exact `"HH:MM"` match, so polling more
 * than once inside the same due minute would return the same intent
 * twice — `tick` itself doesn't dedupe across calls. Guarded here with
 * an in-memory `Set<"${chatId}:${kind}:${dayKey}">` of already-posted
 * intents; bounded by (chats × 2 wake kinds × Days actually seen) and
 * never cleared — acceptable for a Phase 1 process lifetime, revisit
 * if this becomes a real memory concern at scale.
 */
import {
  daySummaryFallbackTurn,
  reminderFallbackTurn,
  tick,
  type SessionHub,
  type Store,
  type TurnResult,
  type WakeIntent,
} from "@sobri/core";
import {
  postReminder,
  type ReminderMessageRegistry,
} from "./reminder.ts";
import { postDaySummary } from "./daysummary.ts";
import type { OutboundSender } from "./outbound.ts";

/** T41.1 — default poll interval; well under a minute so no due HH:MM window is missed. */
export const DEFAULT_SCHEDULER_INTERVAL_MS = 30_000;

export type SchedulerLoopDeps = {
  readonly store: Store;
  readonly hub: SessionHub;
  readonly sender: OutboundSender;
  /** Shared with `turn.ts`'s T42 chrome hygiene — same registry instance both read/write. */
  readonly reminderRegistry: ReminderMessageRegistry;
  /**
   * Agent T56 — run the core Reminder Session turn for this wake and hand
   * back what to post. Absent (no `MODEL_ID` configured) means core's own
   * fallback Reminder turn is posted; either way the text and buttons come
   * from core, never from this adapter.
   */
  readonly runReminderTurn?: (intent: WakeIntent) => Promise<TurnResult>;
  /**
   * Agent T57 — same contract for the Deadline wake's Day Summary turn.
   * Absent means core's plain factual Summary is posted instead.
   */
  readonly runSummaryTurn?: (intent: WakeIntent) => Promise<TurnResult>;
  readonly now?: () => Date;
};

function intentKey(intent: WakeIntent): string {
  return `${intent.chatId}:${intent.kind}:${intent.dayKey}`;
}

/**
 * Agent T56/T57 — run a scheduler wake's Session turn, falling back to
 * core's plain text if it throws (model error, or an over-long custom
 * label rejected by core T22). The wake is already marked fired by then,
 * so an unhandled throw here would mean **nothing** posted in that chat
 * for that Day — worse for the rhythm than a voiceless post. Only the
 * turn is guarded: a failing `sendMessage` is the outbound path's own
 * problem (T33) and must still surface.
 *
 * `undefined` runner (no agent wired, e.g. in tests) takes the same
 * fallback, so both paths post core copy and never adapter copy.
 */
async function turnOrFallback(
  run: ((intent: WakeIntent) => Promise<TurnResult>) | undefined,
  intent: WakeIntent,
  fallback: () => TurnResult,
): Promise<TurnResult> {
  if (run === undefined) return fallback();
  try {
    return await run(intent);
  } catch (err: unknown) {
    console.error(
      `scheduler loop: ${intent.kind} turn failed, posting fallback`,
      err,
    );
    return fallback();
  }
}

/** T41.1/T41.2/T41.3/T41.4 — one tick: core scans+applies, this posts I/O for intents not already fired. */
export async function runSchedulerTick(
  deps: SchedulerLoopDeps,
  fired: Set<string>,
): Promise<WakeIntent[]> {
  const now = deps.now?.() ?? new Date();
  const intents = tick(deps.store, deps.hub, now);

  const processed: WakeIntent[] = [];
  for (const intent of intents) {
    const key = intentKey(intent);
    if (fired.has(key)) continue;
    fired.add(key);

    if (intent.kind === "reminder") {
      await postReminder(
        deps.sender,
        intent,
        deps.reminderRegistry,
        await turnOrFallback(deps.runReminderTurn, intent, reminderFallbackTurn),
      );
    } else {
      await postDaySummary(
        deps.sender,
        deps.store,
        intent,
        await turnOrFallback(deps.runSummaryTurn, intent, () =>
          daySummaryFallbackTurn(deps.store, intent.chatId, intent.dayKey),
        ),
      );
    }
    processed.push(intent);
  }
  return processed;
}

/** T41.1 — interval timer calling {@link runSchedulerTick}; returns a stop function. */
export function startSchedulerLoop(
  deps: SchedulerLoopDeps,
  intervalMs: number = DEFAULT_SCHEDULER_INTERVAL_MS,
): () => void {
  const fired = new Set<string>();
  const timer = setInterval(() => {
    runSchedulerTick(deps, fired).catch((err: unknown) => {
      console.error("scheduler loop: tick failed", err);
    });
  }, intervalMs);
  return () => clearInterval(timer);
}
