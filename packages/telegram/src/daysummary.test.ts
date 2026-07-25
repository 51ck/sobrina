import { describe, expect, test } from "bun:test";
import {
  closeDayAtDeadline,
  ensureOpenDay,
  joinChecklist,
  recordCheckIn,
} from "@sobri/core";
import { postDaySummary } from "./daysummary.ts";
import { toChatId, toMemberId } from "./identity.ts";
import { fakeSender, useMigratedStore } from "./test-helpers.ts";

describe("T40.1/T40.4 — postDaySummary", () => {
  const { freshStore } = useMigratedStore("daysummary");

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
