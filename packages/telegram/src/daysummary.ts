/**
 * Day Summary delivery (T40). See
 * .scratch/telegram/issues/11-day-summary-delivery.md,
 * spec/daily-rhythm.md (Day Summary), spec/stats.md (Voice — never
 * lead with Antistreak).
 *
 * On a Deadline `WakeIntent` (core `tick` already ran `closeDayAtDeadline`
 * / T16 before returning it), load core's `daySummaryFacts` (T23) and
 * post a **normal group message** — no Antistreak list, no agent prose
 * yet (agent board unbuilt in this repo phase; minimal factual Russian
 * stub only).
 *
 * T40.3 (locked): Summary is a **plain post**, not a reply to the
 * Reminder message — "a normal post after Deadline" per
 * spec/telegram-ux.md's Hygiene section, and there's no reliable single
 * Reminder message to reply to (a chat can have many Check-ins/edits
 * between Reminder and Deadline).
 */
import {
  daySummaryFacts,
  type DaySummaryFacts,
  type Store,
  type WakeIntent,
} from "@sobri/core";
import { sendMessage, type OutboundSender } from "./outbound.ts";
import { fromChatId } from "./identity.ts";

const EMPTY_CHECKLIST_REPLY = "Сегодня в Чек-листе никого не было.";
const QUIET_DAY_REPLY = "Тихий день — трезвых отметок не было.";

/** T40.2 — minimal factual Russian stub; no Antistreak, no shame parade on an empty Checklist. */
export function formatDaySummary(facts: DaySummaryFacts): string {
  if (facts.checklistEmpty) return EMPTY_CHECKLIST_REPLY;
  if (facts.quiet) return QUIET_DAY_REPLY;
  return [
    `Трезвые: ${facts.soberMemberIds.length}`,
    `Оступились: ${facts.slipMemberIds.length}`,
  ].join("\n");
}

export type DaySummaryPostResult = {
  readonly telegramChatId: number;
  readonly messageId: number;
};

/**
 * T40.1/T40.2/T40.3 — load facts for the Deadline intent's Day, post
 * as a plain message. `intent.kind` must be `"deadline"` — checked at
 * runtime (not narrowed in the type), same reasoning as {@link
 * import("./reminder.ts").postReminder}.
 */
export async function postDaySummary(
  sender: OutboundSender,
  store: Store,
  intent: WakeIntent,
): Promise<DaySummaryPostResult> {
  if (intent.kind !== "deadline") {
    throw new Error(
      `postDaySummary requires a "deadline" WakeIntent, got "${intent.kind}"`,
    );
  }
  const facts = daySummaryFacts(store, intent.chatId, intent.dayKey);
  const text = formatDaySummary(facts);
  const telegramChatId = fromChatId(intent.chatId);
  const message = await sendMessage(sender, telegramChatId, text);
  return { telegramChatId, messageId: message.message_id };
}
