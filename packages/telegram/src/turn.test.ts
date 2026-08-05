import { describe, expect, test } from "bun:test";
import {
  ASK_WITH_OPTIONS_CAPTION_MAX,
  getOrCreateChat,
  isOnChecklist,
  REMINDER_SOBER_OPTION_ID,
} from "@sobri/core";
import type { MessageTurnEvent, TurnResult } from "@sobri/core";
import { createTurnHandler } from "./turn.ts";
import type { NormalizedInboundEvent } from "./inbound.ts";
import { toChatId, toMemberId } from "./identity.ts";
import { createReminderMessageRegistry } from "./reminder.ts";
import { fakeSender, useMigratedStore } from "./test-helpers.ts";

/** Recording stand-in for core's `createMessageTurnRunner` (T72) — telegram tests never build a real agent. */
function fakeTurnRunner(result: TurnResult = { text: "" }) {
  const calls: MessageTurnEvent[] = [];
  return {
    calls,
    run: async (event: MessageTurnEvent): Promise<TurnResult> => {
      calls.push(event);
      return result;
    },
  };
}

describe("T36 — createTurnHandler, button Check-in branch", () => {
  const { freshStore } = useMigratedStore("turn");

  test("mapped option calls core verbs, no reply sent when nothing to say", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const runner = fakeTurnRunner({ text: "не должно прозвучать" });
    const reminderRegistry = createReminderMessageRegistry();
    reminderRegistry.set(toChatId(-1), 42);
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry,
      runSessionTurn: runner.run,
    });

    const event: NormalizedInboundEvent = {
      kind: "callback_query",
      chat: { id: -1, type: "supergroup" },
      userId: 100,
      text: "askopt:sober",
      askWithOptions: { kind: "option", optionId: REMINDER_SOBER_OPTION_ID },
      // T79 — Check-in taps require the registered Reminder message id.
      messageId: 42,
    };
    await handler(event);

    expect(isOnChecklist(store, toChatId(-1), toMemberId(100))).toBe(true);
    expect(sender.sent).toHaveLength(0);
    // A tap never round-trips the model.
    expect(runner.calls).toHaveLength(0);
  });

  test("unmapped option id falls through to log stub, no core call", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: fakeTurnRunner().run,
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
      runSessionTurn: fakeTurnRunner().run,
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

describe("T37/T72 — free text runs a Session turn, never invents a Check-in", () => {
  const { freshStore } = useMigratedStore("turn");

  test("plain message text does not call any core Check-in verb", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const runner = fakeTurnRunner({ text: "Слышу." });
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: runner.run,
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
    expect(runner.calls).toHaveLength(1);
  });

  test("group text -> runner called once with mapped ids and verbatim text, reply posted", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const runner = fakeTurnRunner({ text: "Я тут." });
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: runner.run,
    });

    const event: NormalizedInboundEvent = {
      kind: "message",
      chat: { id: -7, type: "supergroup" },
      userId: 100,
      text: "  Собри, ты тут?  ",
    };
    await handler(event);

    expect(runner.calls).toHaveLength(1);
    expect(runner.calls[0]?.chatId).toBe(toChatId(-7));
    expect(runner.calls[0]?.memberId).toBe(toMemberId(100));
    expect(runner.calls[0]?.text).toBe("  Собри, ты тут?  ");
    // T72.6 — the "message" default lives in core (createMessageTurnRunner),
    // so the adapter can only guarantee it never names another kind: an
    // omitted kind is correct, "reminder"/"deadline" would swap the whole
    // buildTurnPolicy block and must fail here.
    expect(runner.calls[0]?.kind ?? "message").toBe("message");
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.[1]).toBe("Я тут.");
  });

  test("no userId -> turn event carries no memberId key at all", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const runner = fakeTurnRunner({ text: "Ок." });
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: runner.run,
    });

    const event: NormalizedInboundEvent = {
      kind: "message",
      chat: { id: -8, type: "supergroup" },
      userId: undefined,
      text: "Кто-то без id",
    };
    await handler(event);

    expect(runner.calls).toHaveLength(1);
    expect(Object.hasOwn(runner.calls[0] ?? {}, "memberId")).toBe(false);
  });

  test("non-text message (photo/sticker, text: null) -> no turn, nothing sent", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const runner = fakeTurnRunner({ text: "не должно прозвучать" });
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: runner.run,
    });

    const event: NormalizedInboundEvent = {
      kind: "message",
      chat: { id: -9, type: "supergroup" },
      userId: 100,
      text: null,
    };
    await handler(event);

    expect(runner.calls).toHaveLength(0);
    expect(sender.sent).toHaveLength(0);
  });

  test("whitespace-only text -> no turn, nothing sent", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const runner = fakeTurnRunner({ text: "не должно прозвучать" });
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: runner.run,
    });

    const event: NormalizedInboundEvent = {
      kind: "message",
      chat: { id: -10, type: "supergroup" },
      userId: 100,
      text: "   \n  ",
    };
    await handler(event);

    expect(runner.calls).toHaveLength(0);
    expect(sender.sent).toHaveLength(0);
  });

  test("blank turn text -> nothing sent (staying out of a peer conversation)", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const runner = fakeTurnRunner({ text: "   " });
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: runner.run,
    });

    await handler({
      kind: "message",
      chat: { id: -11, type: "supergroup" },
      userId: 100,
      text: "болтовня соседей",
    });

    expect(runner.calls).toHaveLength(1);
    expect(sender.sent).toHaveLength(0);
  });

  test("turn result with askWithOptions -> sent message carries a reply_markup", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const runner = fakeTurnRunner({
      text: "Как день?",
      askWithOptions: {
        options: [{ id: "sober", label: "Трезв" }],
        allowSkip: false,
        allowReject: false,
      },
    });
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: runner.run,
    });

    await handler({
      kind: "message",
      chat: { id: -12, type: "supergroup" },
      userId: 100,
      text: "как дела",
    });

    expect(sender.sent).toHaveLength(1);
    const extras = sender.sent[0]?.[2] as { reply_markup?: unknown };
    expect(extras.reply_markup).toBeDefined();
  });

  test("T72.4 — a throwing runner never reaches the poll loop: no throw, no send, no Check-in", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: async () => {
        throw new Error("model down");
      },
    });
    getOrCreateChat(store, toChatId(-13));

    await handler({
      kind: "message",
      chat: { id: -13, type: "supergroup" },
      userId: 100,
      text: "сегодня трезв",
    });

    expect(sender.sent).toHaveLength(0);
    expect(isOnChecklist(store, toChatId(-13), toMemberId(100))).toBe(false);
  });

  test("T72.4 — a throwing sender never reaches the poll loop: no throw, no Check-in", async () => {
    const store = await freshStore();
    // Bespoke failing sender: the shared fakeSender always succeeds, and
    // sendWithFallback rethrows once its plain-text retry also fails.
    const attempts: unknown[][] = [];
    const sender = {
      async sendMessage(chatId: number | string, text: string, other?: unknown) {
        attempts.push([chatId, text, other]);
        throw new Error("telegram 403");
      },
      async editMessageText() {
        return true;
      },
      async editMessageReplyMarkup() {
        return true;
      },
    };
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: fakeTurnRunner({ text: "Я тут." }).run,
    });
    getOrCreateChat(store, toChatId(-14));

    await handler({
      kind: "message",
      chat: { id: -14, type: "supergroup" },
      userId: 100,
      text: "сегодня трезв",
    });

    expect(attempts).toHaveLength(2);
    expect(isOnChecklist(store, toChatId(-14), toMemberId(100))).toBe(false);
  });

  test("T72.4 — over-long askWithOptions caption throws in rendering: no throw, no send, no Check-in", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      runSessionTurn: fakeTurnRunner({
        text: "Как день?",
        askWithOptions: {
          options: [
            { id: "sober", label: "я".repeat(ASK_WITH_OPTIONS_CAPTION_MAX + 1) },
          ],
          allowSkip: false,
          allowReject: false,
        },
      }).run,
    });
    getOrCreateChat(store, toChatId(-15));

    await handler({
      kind: "message",
      chat: { id: -15, type: "supergroup" },
      userId: 100,
      text: "как дела",
    });

    expect(sender.sent).toHaveLength(0);
    expect(isOnChecklist(store, toChatId(-15), toMemberId(100))).toBe(false);
  });
});

describe("T79 — agent-built option ids cannot write a Check-in", () => {
  const { freshStore } = useMigratedStore("turn-t79");

  test("T79.2 — colliding sober id on a non-Reminder message writes no Check-in", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const runner = fakeTurnRunner({ text: "не должно прозвучать" });
    // A real Reminder is on record for the chat — the trap is that an
    // agent-built askWithOptions reused the same option id on a *different*
    // message. Only a tap on message 100 (the Reminder) may write.
    const reminderRegistry = createReminderMessageRegistry();
    reminderRegistry.set(toChatId(-50), 100);
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry,
      runSessionTurn: runner.run,
    });

    await handler({
      kind: "callback_query",
      chat: { id: -50, type: "supergroup" },
      userId: 100,
      text: "askopt:sober",
      askWithOptions: { kind: "option", optionId: REMINDER_SOBER_OPTION_ID },
      messageId: 200,
    });

    expect(isOnChecklist(store, toChatId(-50), toMemberId(100))).toBe(false);
    expect(sender.sent).toHaveLength(0);
    expect(runner.calls).toHaveLength(0);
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
    const handler = createTurnHandler({
      store,
      sender,
      reminderRegistry,
      runSessionTurn: fakeTurnRunner().run,
    });

    await handler({
      kind: "callback_query",
      chat: { id: -5, type: "supergroup" },
      userId: 100,
      text: "askopt:sober",
      askWithOptions: { kind: "option", optionId: REMINDER_SOBER_OPTION_ID },
      messageId: 999,
    });

    expect(editCalls).toHaveLength(1);
    expect(editCalls[0]?.[0]).toBe(-5);
    expect(editCalls[0]?.[1]).toBe(999);
  });

  test("no stored Reminder messageId -> no Check-in and no edit", async () => {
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
      runSessionTurn: fakeTurnRunner().run,
    });

    await handler({
      kind: "callback_query",
      chat: { id: -6, type: "supergroup" },
      userId: 100,
      text: "askopt:sober",
      askWithOptions: { kind: "option", optionId: REMINDER_SOBER_OPTION_ID },
      messageId: 999,
    });

    // T79 — without a registered Reminder, sober/slip ids write nothing.
    expect(isOnChecklist(store, toChatId(-6), toMemberId(100))).toBe(false);
    expect(editCalls).toHaveLength(0);
  });
});
