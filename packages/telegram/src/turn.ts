/**
 * Session turn handler composition (T36/T37/T42/T72/T79). See
 * .scratch/telegram/issues/07-button-check-in-core-verbs.md,
 * .scratch/telegram/issues/08-free-text-check-in-handoff.md,
 * .scratch/telegram/issues/13-reminder-chrome-hygiene.md,
 * .scratch/phase1-gaps/issues/01-free-text-turn-wiring.md,
 * .scratch/phase1-gaps/issues/04-agent-option-id-collision.md.
 *
 * Plugs into inbound.ts's injectable `onTurn` hook (T32, built exactly
 * for this): a button Check-in tap calls core verbs directly, replies
 * only if there's something to say, and (T42) tidies the Reminder
 * message's keyboard on success. Since T72 free text no longer dead-ends
 * in the log stub — it runs a core Session turn (`runSessionTurn`,
 * injected) and posts whatever came back. Unmapped callbacks and
 * non-text messages (photos, stickers: `text: null` from inbound.ts)
 * still fall through to that log stub.
 *
 * **No adapter NLU/heuristic** turns free text into a Check-in status
 * (T37, still the rule): this file never inspects the text. Either a
 * button tap names the intent, or core's agent owns the classification.
 */
import type { MessageTurnEvent, Store, TurnResult } from "@sobri/core";
import { logTurn, type InboundTurnHook } from "./inbound.ts";
import { handleButtonCheckIn, optionIdToCheckInIntent } from "./buttoncheckin.ts";
import { postTurnResult, sendMessage, type OutboundSender } from "./outbound.ts";
import { tidyReminderChrome } from "./reminderchrome.ts";
import { toChatId, toMemberId } from "./identity.ts";
import type { KeyboardSender } from "./askwithoptions.ts";
import type { ReminderMessageRegistry } from "./reminder.ts";

export type TurnHandlerDeps = {
  readonly store: Store;
  readonly sender: OutboundSender & KeyboardSender;
  /** Shared with the scheduler loop (T41) — same registry instance both read/write. */
  readonly reminderRegistry: ReminderMessageRegistry;
  /**
   * T72 — core's member-driven Session turn (`createMessageTurnRunner`),
   * injected the same way the scheduler injects `runReminderTurn` /
   * `runSummaryTurn` so this module builds no agent of its own.
   */
  readonly runSessionTurn: (event: MessageTurnEvent) => Promise<TurnResult>;
};

/**
 * T72.4 — deadline for one core Session turn. `runSessionTurn` runs while
 * this chat holds its `SessionHub` mutex, so a request that never settles
 * (hung provider socket, no transport timeout) pins the mutex forever: the
 * chat's queue never drains and, since grammy polls updates sequentially,
 * the whole bot stalls behind it. Bounding the wait turns "bot is dead"
 * into "one dropped turn". Tunable — Phase 3 revisits it alongside the
 * other caps (recall/history limits) once real provider latency is known.
 */
const SESSION_TURN_TIMEOUT_MS = 60_000;

/** T36/T37/T42 — the real turn body `main.ts` wires in, replacing inbound.ts's log-only default. */
export function createTurnHandler(deps: TurnHandlerDeps): InboundTurnHook {
  return async (event) => {
    if (
      event.kind === "callback_query" &&
      event.chat !== undefined &&
      event.userId !== undefined &&
      event.askWithOptions?.kind === "option"
    ) {
      const intent = optionIdToCheckInIntent(event.askWithOptions.optionId);
      // T79.1 — a sober/slip option id alone is not enough. Agent-built
      // askWithOptions can reuse those ids; only a tap on the registered
      // Reminder message may write a Check-in.
      const chat = event.chat;
      const reminderMessageId = deps.reminderRegistry.get(toChatId(chat.id));
      const isRegisteredReminder =
        event.messageId !== undefined &&
        reminderMessageId !== undefined &&
        event.messageId === reminderMessageId;
      if (intent !== undefined && isRegisteredReminder) {
        const result = handleButtonCheckIn(deps.store, {
          telegramChatId: chat.id,
          telegramUserId: event.userId,
          intent,
        });
        if (result.reply !== null) {
          await sendMessage(deps.sender, chat.id, result.reply);
        }
        if (result.ok) {
          await tidyReminderChrome(deps.sender, deps.reminderRegistry, chat.id);
        }
        return;
      }
    }
    // T72.1 — member said something: run the core Session turn and post
    // its result. No text inspection here (T37's no-adapter-NLU rule);
    // core decides whether that was a Check-in, a question, or nothing.
    const chat = event.chat;
    if (
      event.kind === "message" &&
      chat !== undefined &&
      typeof event.text === "string" &&
      event.text.trim() !== ""
    ) {
      // T72.4 — failure isolation: handleInboundEvent awaits this hook
      // inside sessionHub.runTurn and Grammy awaits that, so a throw
      // (model outage, CaptionTooLongError out of keyboard rendering)
      // would reach the poll loop. Log and return instead — and never
      // post an invented Check-in outcome or a fabricated status to
      // cover it up; silence is the correct failure mode.
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // T72.4 — race the turn against SESSION_TURN_TIMEOUT_MS. On
        // timeout we throw into the catch below, which logs
        // `telegram.turn_failed` and stays silent: posting a fallback
        // line here would be inventing a reply for a turn whose outcome
        // we don't know, i.e. risking a fabricated Check-in status.
        // Silence is the correct failure mode. The timer is cleared on
        // every settled path so a resolved turn can't hold the process
        // open on an idle event-loop handle.
        const result = await Promise.race([
          deps.runSessionTurn({
            chatId: toChatId(chat.id),
            ...(event.userId === undefined
              ? {}
              : { memberId: toMemberId(event.userId) }),
            text: event.text,
          }),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              reject(
                new Error(
                  `session turn exceeded ${String(SESSION_TURN_TIMEOUT_MS)}ms`,
                ),
              );
            }, SESSION_TURN_TIMEOUT_MS);
          }),
        ]);
        await postTurnResult(deps.sender, chat.id, result);
      } catch (error) {
        console.log(
          JSON.stringify({
            event: "telegram.turn_failed",
            chatId: chat.id,
            userId: event.userId ?? null,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }
      return;
    }
    // T37.1/T37.3 — anything left (unmapped callbacks, non-text messages
    // like photos or stickers, which arrive with `text: null`) just logs;
    // it already reached the Session turn same as always (T32).
    logTurn(event);
  };
}
