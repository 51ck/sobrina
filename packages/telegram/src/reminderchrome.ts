/**
 * Reminder chrome hygiene (T42). See
 * .scratch/telegram/issues/13-reminder-chrome-hygiene.md,
 * spec/telegram-ux.md (Hygiene — edit-in-place, no proactive
 * user-message deletes).
 *
 * After a successful button Check-in, the Reminder keyboard has done
 * its job — prefer editing it away ({@link clearInlineKeyboard}, T34.4)
 * over leaving stale buttons or posting a new keyboard. **Never**
 * deletes anything; a failed edit falls back to one short ack message
 * instead (T42.3).
 */
import { clearInlineKeyboard, type KeyboardSender } from "./askwithoptions.ts";
import { sendMessage, type OutboundSender } from "./outbound.ts";
import { toChatId } from "./identity.ts";
import type { ReminderMessageRegistry } from "./reminder.ts";

const CHECKIN_ACK_FALLBACK = "Отмечено.";

/**
 * T42.1/T42.3 — clear the stored Reminder message's keyboard for this
 * chat; no-op if no messageId is on record (no Reminder posted yet, or
 * chrome already tidied). On edit failure, send one short ack instead
 * — never a delete, never a retry loop.
 */
export async function tidyReminderChrome(
  sender: OutboundSender & KeyboardSender,
  registry: ReminderMessageRegistry,
  telegramChatId: number,
): Promise<void> {
  const messageId = registry.get(toChatId(telegramChatId));
  if (messageId === undefined) return;

  try {
    await clearInlineKeyboard(sender, telegramChatId, messageId);
  } catch {
    await sendMessage(sender, telegramChatId, CHECKIN_ACK_FALLBACK);
  }
}
