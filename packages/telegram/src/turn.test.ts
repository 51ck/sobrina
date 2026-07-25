import { describe, expect, test } from "bun:test";
import {
  getOrCreateChat,
  isOnChecklist,
  REMINDER_SOBER_OPTION_ID,
} from "@sobri/core";
import { createTurnHandler } from "./turn.ts";
import type { NormalizedInboundEvent } from "./inbound.ts";
import { toChatId, toMemberId } from "./identity.ts";
import { createReminderMessageRegistry } from "./reminder.ts";
import { fakeSender, useMigratedStore } from "./test-helpers.ts";

describe("T36 — createTurnHandler, button Check-in branch", () => {
  const { freshStore } = useMigratedStore("turn");

  test("mapped option calls core verbs, no reply sent when nothing to say", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
    });

    const event: NormalizedInboundEvent = {
      kind: "callback_query",
      chat: { id: -1, type: "supergroup" },
      userId: 100,
      text: "askopt:sober",
      askWithOptions: { kind: "option", optionId: REMINDER_SOBER_OPTION_ID },
    };
    await handler(event);

    expect(isOnChecklist(store, toChatId(-1), toMemberId(100))).toBe(true);
    expect(sender.sent).toHaveLength(0);
  });

  test("unmapped option id falls through to log stub, no core call", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
    });

    const event: NormalizedInboundEvent = {
      kind: "callback_query",
      chat: { id: -2, type: "supergroup" },
      userId: 100,
      text: "askopt:something-else",
      askWithOptions: { kind: "option", optionId: "something-else" },
    };
    await handler(event);

    const rows = store.db.query("SELECT COUNT(*) AS n FROM chats").get() as {
      n: number;
    };
    expect(rows.n).toBe(0);
  });

  test("skip/reject askWithOptions results fall through, no core call", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
    });

    const event: NormalizedInboundEvent = {
      kind: "callback_query",
      chat: { id: -3, type: "supergroup" },
      userId: 100,
      text: "askopt:__skip__",
      askWithOptions: { kind: "skip" },
    };
    await handler(event);

    const rows = store.db.query("SELECT COUNT(*) AS n FROM chats").get() as {
      n: number;
    };
    expect(rows.n).toBe(0);
  });
});

describe("T37 — createTurnHandler, free text never invents a Check-in", () => {
  const { freshStore } = useMigratedStore("turn");

  test("plain message text does not call any core Check-in verb", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
    });
    getOrCreateChat(store, toChatId(-4));

    const event: NormalizedInboundEvent = {
      kind: "message",
      chat: { id: -4, type: "supergroup" },
      userId: 100,
      text: "Красавчик",
    };
    await handler(event);

    expect(isOnChecklist(store, toChatId(-4), toMemberId(100))).toBe(false);
    expect(sender.sent).toHaveLength(0);
  });
});

describe("T42 — createTurnHandler tidies Reminder chrome on a successful Check-in", () => {
  const { freshStore } = useMigratedStore("turn");

  test("stored Reminder messageId -> keyboard cleared after the tap", async () => {
    const store = await freshStore();
    const editCalls: unknown[][] = [];
    const sender = {
      sent: [] as unknown[][],
      async sendMessage(chatId: number | string, text: string, other?: unknown) {
        this.sent.push([chatId, text, other]);
        return { message_id: 1 };
      },
      async editMessageText() {
        return true;
      },
      async editMessageReplyMarkup(
        chatId: number | string,
        messageId: number,
        other?: unknown,
      ) {
        editCalls.push([chatId, messageId, other]);
        return true;
      },
    };
    const reminderRegistry = createReminderMessageRegistry();
    reminderRegistry.set(toChatId(-5), 999);
    const handler = createTurnHandler({ store, sender, reminderRegistry });

    await handler({
      kind: "callback_query",
      chat: { id: -5, type: "supergroup" },
      userId: 100,
      text: "askopt:sober",
      askWithOptions: { kind: "option", optionId: REMINDER_SOBER_OPTION_ID },
    });

    expect(editCalls).toHaveLength(1);
    expect(editCalls[0]?.[0]).toBe(-5);
    expect(editCalls[0]?.[1]).toBe(999);
  });

  test("no stored messageId -> no edit attempted", async () => {
    const store = await freshStore();
    const editCalls: unknown[][] = [];
    const sender = {
      sent: [] as unknown[][],
      async sendMessage(chatId: number | string, text: string, other?: unknown) {
        this.sent.push([chatId, text, other]);
        return { message_id: 1 };
      },
      async editMessageText() {
        return true;
      },
      async editMessageReplyMarkup(
        chatId: number | string,
        messageId: number,
        other?: unknown,
      ) {
        editCalls.push([chatId, messageId, other]);
        return true;
      },
    };
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
    });

    await handler({
      kind: "callback_query",
      chat: { id: -6, type: "supergroup" },
      userId: 100,
      text: "askopt:sober",
      askWithOptions: { kind: "option", optionId: REMINDER_SOBER_OPTION_ID },
    });

    expect(editCalls).toHaveLength(0);
  });
});
