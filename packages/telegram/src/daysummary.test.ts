import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  closeDayAtDeadline,
  ensureOpenDay,
  joinChecklist,
  migrate,
  openStore,
  recordCheckIn,
  type Store,
} from "@sobri/core";
import { formatDaySummary, postDaySummary } from "./daysummary.ts";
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
    dir = mkdtempSync(join(tmpdir(), "sobri-telegram-daysummary-"));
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
      return { message_id: 42 };
    },
    async editMessageText() {
      return true;
    },
  };
}

describe("T40.2 — formatDaySummary", () => {
  test("empty Checklist -> soft line, no shame parade", () => {
    const text = formatDaySummary({
      chatId: "x",
      dayKey: "2024-01-01",
      soberMemberIds: [],
      slipMemberIds: [],
      checklistEmpty: true,
      quiet: false,
    });
    expect(text).toBe("Сегодня в Чек-листе никого не было.");
  });

  test("quiet Day (non-empty Checklist, zero sober) -> soft line", () => {
    const text = formatDaySummary({
      chatId: "x",
      dayKey: "2024-01-01",
      soberMemberIds: [],
      slipMemberIds: ["m1"],
      checklistEmpty: false,
      quiet: true,
    });
    expect(text.toLowerCase()).toContain("тихий");
  });

  test("normal Day -> factual counts, no Antistreak wording", () => {
    const text = formatDaySummary({
      chatId: "x",
      dayKey: "2024-01-01",
      soberMemberIds: ["m1", "m2"],
      slipMemberIds: ["m3"],
      checklistEmpty: false,
      quiet: false,
    });
    expect(text).toContain("Трезвые: 2");
    expect(text).toContain("Оступились: 1");
    expect(text.toLowerCase()).not.toContain("антистрик");
  });
});

describe("T40.1/T40.4 — postDaySummary", () => {
  const { freshStore } = useMigratedStore();

  test("empty Checklist -> one Summary message, no shame parade", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const coreChatId = toChatId(-100);
    const dayKey = "2024-01-01";
    ensureOpenDay(store, coreChatId, dayKey);
    closeDayAtDeadline(store, coreChatId, dayKey);

    const result = await postDaySummary(sender, store, {
      chatId: coreChatId,
      kind: "deadline",
      dayKey,
    });

    expect(sender.sent).toHaveLength(1);
    expect(result.telegramChatId).toBe(-100);
    const [, text] = sender.sent[0] as [number, string];
    expect(text).toBe("Сегодня в Чек-листе никого не было.");
  });

  test("closed Day with fixtures -> one factual Summary message", async () => {
    const store = await freshStore();
    const sender = fakeSender();
    const coreChatId = toChatId(-200);
    const dayKey = "2024-01-01";
    ensureOpenDay(store, coreChatId, dayKey);
    joinChecklist(store, coreChatId, toMemberId(1));
    joinChecklist(store, coreChatId, toMemberId(2));
    recordCheckIn(store, coreChatId, toMemberId(1), dayKey, "sober");
    recordCheckIn(store, coreChatId, toMemberId(2), dayKey, "slip");
    closeDayAtDeadline(store, coreChatId, dayKey);

    await postDaySummary(sender, store, {
      chatId: coreChatId,
      kind: "deadline",
      dayKey,
    });

    expect(sender.sent).toHaveLength(1);
    const [, text] = sender.sent[0] as [number, string];
    expect(text).toContain("Трезвые: 1");
    expect(text).toContain("Оступились: 1");
  });
});
