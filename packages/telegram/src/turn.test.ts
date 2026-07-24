import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getOrCreateChat,
  isOnChecklist,
  migrate,
  openStore,
  REMINDER_SOBER_OPTION_ID,
  type Store,
} from "@sobri/core";
import { createTurnHandler } from "./turn.ts";
import type { NormalizedInboundEvent } from "./inbound.ts";
import { toChatId, toMemberId } from "./identity.ts";
import type { OutboundSender } from "./outbound.ts";

function useMigratedStore() {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), "sobri-telegram-turn-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

function fakeSender(): OutboundSender & { sent: unknown[][] } {
  const sent: unknown[][] = [];
  return {
    sent,
    async sendMessage(chatId, text, other) {
      sent.push([chatId, text, other]);
      return { message_id: 1 };
    },
    async editMessageText() {
      return true;
    },
  };
}

describe("T36 — createTurnHandler, button Check-in branch", () => {
  const { freshStore } = useMigratedStore();

  test("mapped option calls core verbs, no reply sent when nothing to say", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const handler = createTurnHandler({ store, sender });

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
    const handler = createTurnHandler({ store, sender });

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
    const handler = createTurnHandler({ store, sender });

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
  const { freshStore } = useMigratedStore();

  test("plain message text does not call any core Check-in verb", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const handler = createTurnHandler({ store, sender });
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
