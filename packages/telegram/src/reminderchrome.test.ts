import { describe, expect, test } from "bun:test";
import { tidyReminderChrome } from "./reminderchrome.ts";
import { createReminderMessageRegistry } from "./reminder.ts";

function sender(overrides: {
  editMessageReplyMarkup?: () => Promise<unknown>;
}) {
  const sendCalls: unknown[][] = [];
  return {
    sendCalls,
    async sendMessage(chatId: number | string, text: string, other?: unknown) {
      sendCalls.push([chatId, text, other]);
      return { message_id: 1 };
    },
    async editMessageText() {
      return true;
    },
    editMessageReplyMarkup:
      overrides.editMessageReplyMarkup ??
      (async () => true),
  };
}

describe("T42.1 — tidyReminderChrome", () => {
  test("no stored messageId -> no-op, nothing sent or edited", async () => {
    let editCalled = false;
    const s = sender({
      editMessageReplyMarkup: async () => {
        editCalled = true;
        return true;
      },
    });
    const registry = createReminderMessageRegistry();

    await tidyReminderChrome(s, registry, "tg:chat:-1", -1);

    expect(editCalled).toBe(false);
    expect(s.sendCalls).toHaveLength(0);
  });

  test("stored messageId -> clears the keyboard, no fallback ack", async () => {
    const calls: unknown[][] = [];
    const s = sender({
      editMessageReplyMarkup: async (
        chatId?: unknown,
        messageId?: unknown,
        other?: unknown,
      ) => {
        calls.push([chatId, messageId, other]);
        return true;
      },
    });
    const registry = createReminderMessageRegistry();
    registry.set("tg:chat:-1", 42);

    await tidyReminderChrome(s, registry, "tg:chat:-1", -1);

    expect(calls).toHaveLength(1);
    expect(s.sendCalls).toHaveLength(0);
  });
});

describe("T42.3 — edit failure fallback", () => {
  test("editMessageReplyMarkup throws -> one short ack sent, never a delete/retry", async () => {
    const s = sender({
      editMessageReplyMarkup: async () => {
        throw new Error("bot lost admin rights");
      },
    });
    const registry = createReminderMessageRegistry();
    registry.set("tg:chat:-1", 42);

    await tidyReminderChrome(s, registry, "tg:chat:-1", -1);

    expect(s.sendCalls).toHaveLength(1);
    expect(s.sendCalls[0]?.[0]).toBe(-1);
    expect(typeof s.sendCalls[0]?.[1]).toBe("string");
  });
});
