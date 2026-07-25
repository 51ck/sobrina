/**
 * Day Summary delivery (T40). See
 * .scratch/telegram/issues/11-day-summary-delivery.md,
 * spec/daily-rhythm.md (Day Summary), spec/stats.md (Voice — never
 * lead with Antistreak).
 *
 * On a Deadline `WakeIntent` (core `tick` already ran `closeDayAtDeadline`
 * / T16 before returning it), post the Summary turn core returned as a
 * **normal group message**. Since agent T57 the Summary is a real Session
 * turn (`runTurn` with `kind: "deadline"`, narrating core's `daySummaryFacts`
 * / T23); this module authors no Summary copy — when no turn is supplied
 * the plain factual fallback comes from core too.
 *
 * T40.3 (locked): Summary is a **plain post**, not a reply to the
 * Reminder message — "a normal post after Deadline" per
 * spec/telegram-ux.md's Hygiene section, and there's no reliable single
 * Reminder message to reply to (a chat can have many Check-ins/edits
 * between Reminder and Deadline).
 */
import {
  daySummaryFallbackTurn,
  type Store,
  type TurnResult,
  type WakeIntent,
} from "@sobri/core";
import { sendMessage, type OutboundSender } from "./outbound.ts";
import { fromChatId } from "./identity.ts";

export type DaySummaryPostResult = {
  readonly telegramChatId: number;
  readonly messageId: number;
};

/**
 * T40.1/T40.2/T40.3/T57.1 — post the Summary for the Deadline intent's Day
 * as a plain message. `intent.kind` must be `"deadline"` — checked at
 * runtime (not narrowed in the type), same reasoning as {@link
 * import("./reminder.ts").postReminder}.
 */
export async function postDaySummary(
  sender: OutboundSender,
  store: Store,
  intent: WakeIntent,
  turn?: TurnResult,
): Promise<DaySummaryPostResult> {
  if (intent.kind !== "deadline") {
    throw new Error(
      `postDaySummary requires a "deadline" WakeIntent, got "${intent.kind}"`,
    );
  }
  const summary =
    turn ?? daySummaryFallbackTurn(store, intent.chatId, intent.dayKey);
  const telegramChatId = fromChatId(intent.chatId);
  const message = await sendMessage(sender, telegramChatId, summary.text);
  return { telegramChatId, messageId: message.message_id };
}
