/**
 * Session turn handler composition (T36/T37/T42). See
 * .scratch/telegram/issues/07-button-check-in-core-verbs.md,
 * .scratch/telegram/issues/08-free-text-check-in-handoff.md,
 * .scratch/telegram/issues/13-reminder-chrome-hygiene.md.
 *
 * Plugs into inbound.ts's injectable `onTurn` hook (T32, built exactly
 * for this): a button Check-in tap calls core verbs directly, replies
 * only if there's something to say, and (T42) tidies the Reminder
 * message's keyboard on success; everything else (free text, unmapped
 * callbacks) falls through to the same log stub T32 shipped with —
 * **no adapter NLU/heuristic** turns free text into a Check-in status
 * (T37, explicit out of scope). Real intent classification from free
 * text waits for the agent board's Mastra tools (core T24) to exist;
 * until then this is handoff-only, per T37.3.
 */
import type { Store } from "@sobri/core";
import { logTurn, type InboundTurnHook } from "./inbound.ts";
import { handleButtonCheckIn, optionIdToCheckInIntent } from "./buttoncheckin.ts";
import { sendMessage, type OutboundSender } from "./outbound.ts";
import { tidyReminderChrome } from "./reminderchrome.ts";
import { toChatId } from "./identity.ts";
import type { KeyboardSender } from "./askwithoptions.ts";
import type { ReminderMessageRegistry } from "./reminder.ts";

export type TurnHandlerDeps = {
  readonly store: Store;
  readonly sender: OutboundSender & KeyboardSender;
  /** Shared with the scheduler loop (T41) — same registry instance both read/write. */
  readonly reminderRegistry: ReminderMessageRegistry;
};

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
      if (intent !== undefined) {
        const chat = event.chat;
        const result = handleButtonCheckIn(deps.store, {
          telegramChatId: chat.id,
          telegramUserId: event.userId,
          intent,
        });
        if (result.reply !== null) {
          await sendMessage(deps.sender, chat.id, result.reply);
        }
        if (result.ok) {
          await tidyReminderChrome(
            deps.sender,
            deps.reminderRegistry,
            toChatId(chat.id),
            chat.id,
          );
        }
        return;
      }
    }
    // T37.1/T37.3 — free text (and any callback we don't map above)
    // just logs; it already reached the Session turn same as always
    // (T32), which is all this theme requires before the agent board
    // adds real classification.
    logTurn(event);
  };
}
