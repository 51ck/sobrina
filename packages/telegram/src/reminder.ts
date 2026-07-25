/**
 * Reminder delivery (T35 + agent T56). See
 * .scratch/telegram/issues/06-reminder-delivery.md,
 * .scratch/agent/issues/07-reminder-voice-askwithoptions-defaults.md,
 * spec/daily-rhythm.md (Reminder).
 *
 * Posts on a Reminder `WakeIntent` (from core `tick`, T21/T41). Since
 * T56 this module **only posts a core turn result** — it authors no
 * Reminder copy and picks no button labels of its own (T35's stub text is
 * gone; the fallback text lives in core's `reminderFallbackTurn`, used
 * when no agent turn ran because no `MODEL_ID` is configured).
 */
import { reminderFallbackTurn, type TurnResult, type WakeIntent } from "@sobri/core";
import { toInlineKeyboard } from "./askwithoptions.ts";
import { sendMessage, type OutboundSender } from "./outbound.ts";
import { fromChatId } from "./identity.ts";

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
 * T35.2/T35.3/T56.1 — post the Reminder turn's text + its closed choice,
 * remember the messageId. `intent.kind` must be `"reminder"` — checked at
 * runtime (not narrowed in the type) since real callers (T41's scheduler
 * loop) get a plain `WakeIntent` out of a `for...of` over `tick`'s
 * mixed-kind result and branch on `kind` themselves.
 *
 * `turn` is whatever core's Reminder Session turn returned (`runTurn`
 * with `kind: "reminder"` attaches the default Красавчик / Оступился
 * options when the agent supplied none). This function renders whatever
 * options the turn carried, and none if it carried none. Omitting `turn`
 * posts core's fallback Reminder — never adapter-authored copy.
 */
export async function postReminder(
  sender: OutboundSender,
  intent: WakeIntent,
  registry: ReminderMessageRegistry,
  turn: TurnResult = reminderFallbackTurn(),
): Promise<ReminderPostResult> {
  if (intent.kind !== "reminder") {
    throw new Error(
      `postReminder requires a "reminder" WakeIntent, got "${intent.kind}"`,
    );
  }
  const telegramChatId = fromChatId(intent.chatId);
  const keyboard =
    turn.askWithOptions === undefined
      ? undefined
      : toInlineKeyboard(turn.askWithOptions);

  const message = await sendMessage(sender, telegramChatId, turn.text, {
    reply_markup: keyboard,
  });
  registry.set(intent.chatId, message.message_id);
  return { telegramChatId, messageId: message.message_id };
}
