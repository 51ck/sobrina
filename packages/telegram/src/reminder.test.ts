import { describe, expect, test } from "bun:test";
import { createReminderMessageRegistry, postReminder } from "./reminder.ts";
import { REMINDER_FALLBACK_TEXT } from "@sobri/core";
import { toChatId } from "./identity.ts";
import { fakeSender } from "./test-helpers.ts";

describe("T35.2/T35.4 — postReminder", () => {
  test("posts to the mapped Telegram chat with two default buttons", async () => {
    const sender = fakeSender(777);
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

  test("T56.1 — posts the core turn's text and its options, nothing of its own", async () => {
    const sender = fakeSender(777);
    const turn = {
      text: "Ну что, как день прошёл?",
      askWithOptions: {
        options: [{ id: "sober", label: "Держался" }],
        allowSkip: false,
        allowReject: false,
      },
    };

    await postReminder(
      sender,
      { chatId: toChatId(-100555), kind: "reminder", dayKey: "2024-01-01" },
      createReminderMessageRegistry(),
      turn,
    );

    const [, text, other] = sender.sent[0] as [
      number,
      string,
      { reply_markup?: { inline_keyboard: { text: string }[][] } },
    ];
    expect(text).toBe("Ну что, как день прошёл?");
    expect(
      (other.reply_markup?.inline_keyboard.flat() ?? []).map((b) => b.text),
    ).toEqual(["Держался"]);
  });

  test("T56.1 — with no turn supplied, core's fallback Reminder is posted", async () => {
    const sender = fakeSender(777);
    await postReminder(
      sender,
      { chatId: toChatId(-100555), kind: "reminder", dayKey: "2024-01-01" },
      createReminderMessageRegistry(),
    );

    const [, text] = sender.sent[0] as [number, string, unknown];
    expect(text).toBe(REMINDER_FALLBACK_TEXT);
  });

  test("T35.3 — remembers the posted messageId in the registry", async () => {
    const sender = fakeSender(777);
    const registry = createReminderMessageRegistry();
    const intent = { chatId: toChatId(-1), kind: "reminder" as const, dayKey: "2024-01-01" };
    const result = await postReminder(sender, intent, registry);

    expect(result.messageId).toBe(777);
    expect(registry.get(intent.chatId)).toBe(777);
  });
});
