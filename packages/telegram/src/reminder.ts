/**
 * Reminder delivery (T35). See
 * .scratch/telegram/issues/06-reminder-delivery.md,
 * spec/daily-rhythm.md (Reminder).
 *
 * Posts on a Reminder `WakeIntent` (from core `tick`, T21/T41): text +
 * the default sober/slip buttons. **Minimal stub** text until agent
 * T56 lands a real Session-turn Reminder result — this module must
 * never grow product Reminder copy of its own once T56 ships (ticket's
 * explicit "do not author product Reminder after T56").
 */
import {
  createAskWithOptions,
  REMINDER_DEFAULT_OPTIONS,
  type WakeIntent,
} from "@sobri/core";
import { toInlineKeyboard } from "./askwithoptions.ts";
import { sendMessage, type OutboundSender } from "./outbound.ts";
import { fromChatId } from "./identity.ts";

/** T35.1 — stub only; agent T56 replaces this with the real turn-result text. */
const REMINDER_STUB_TEXT = "Время отметиться.";

/** T35.3 — coreChatId -> last posted Reminder messageId, for T42's edit-in-place. */
export type ReminderMessageRegistry = Map<string, number>;

export function createReminderMessageRegistry(): ReminderMessageRegistry {
  return new Map();
}

export type ReminderPostResult = {
  readonly telegramChatId: number;
  readonly messageId: number;
};

/**
 * T35.2/T35.3 — post the Reminder message + default buttons, remember
 * the messageId. `intent.kind` must be `"reminder"` — checked at
 * runtime (not narrowed in the type) since real callers (T41's
 * scheduler loop) get a plain `WakeIntent` out of a `for...of` over
 * `tick`'s mixed-kind result and branch on `kind` themselves.
 */
export async function postReminder(
  sender: OutboundSender,
  intent: WakeIntent,
  registry: ReminderMessageRegistry,
): Promise<ReminderPostResult> {
  if (intent.kind !== "reminder") {
    throw new Error(
      `postReminder requires a "reminder" WakeIntent, got "${intent.kind}"`,
    );
  }
  const telegramChatId = fromChatId(intent.chatId);
  const request = createAskWithOptions(REMINDER_DEFAULT_OPTIONS);
  const keyboard = toInlineKeyboard(request);

  const message = await sendMessage(sender, telegramChatId, REMINDER_STUB_TEXT, {
    reply_markup: keyboard,
  });
  registry.set(intent.chatId, message.message_id);
  return { telegramChatId, messageId: message.message_id };
}
