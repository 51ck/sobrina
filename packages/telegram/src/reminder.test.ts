import { describe, expect, test } from "bun:test";
import { createReminderMessageRegistry, postReminder } from "./reminder.ts";
import { toChatId } from "./identity.ts";
import type { OutboundSender } from "./outbound.ts";

function fakeSender(): OutboundSender & { sent: unknown[][] } {
  const sent: unknown[][] = [];
  return {
    sent,
    async sendMessage(chatId, text, other) {
      sent.push([chatId, text, other]);
      return { message_id: 777 };
    },
    async editMessageText() {
      return true;
    },
  };
}

describe("T35.2/T35.4 — postReminder", () => {
  test("posts to the mapped Telegram chat with two default buttons", async () => {
    const sender = fakeSender();
    const registry = createReminderMessageRegistry();
    const result = await postReminder(
      sender,
      { chatId: toChatId(-100555), kind: "reminder", dayKey: "2024-01-01" },
      registry,
    );

    expect(result.telegramChatId).toBe(-100555);
    expect(sender.sent).toHaveLength(1);

    const [chatId, text, other] = sender.sent[0] as [
      number,
      string,
      { reply_markup?: { inline_keyboard: { text: string }[][] } },
    ];
    expect(chatId).toBe(-100555);
    expect(typeof text).toBe("string");
    const buttons = other.reply_markup?.inline_keyboard.flat() ?? [];
    expect(buttons.map((b) => b.text)).toEqual(["Красавчик", "Оступился"]);
  });

  test("T35.3 — remembers the posted messageId in the registry", async () => {
    const sender = fakeSender();
    const registry = createReminderMessageRegistry();
    const intent = { chatId: toChatId(-1), kind: "reminder" as const, dayKey: "2024-01-01" };
    const result = await postReminder(sender, intent, registry);

    expect(result.messageId).toBe(777);
    expect(registry.get(intent.chatId)).toBe(777);
  });
});
