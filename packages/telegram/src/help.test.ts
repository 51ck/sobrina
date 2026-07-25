import { describe, expect, test } from "bun:test";
import {
  fullStats,
  getOrCreateChat,
  joinChecklist,
  recordCheckIn,
} from "@sobri/core";
import { formatProgress, HELP_TEXT } from "./help.ts";
import { toChatId, toMemberId } from "./identity.ts";
import { useMigratedStore } from "./test-helpers.ts";

const { freshStore } = useMigratedStore("help");

describe("T43.1 — HELP_TEXT", () => {
  test("lists the commands and points to free-text talk", () => {
    expect(HELP_TEXT).toContain("/join");
    expect(HELP_TEXT).toContain("/leave");
    expect(HELP_TEXT).toContain("/progress");
    expect(HELP_TEXT).toContain("/settings");
    expect(HELP_TEXT.toLowerCase()).toContain("напиши в чат");
  });
});

describe("T43.2 — formatProgress", () => {
  test("uses core's real fullStats numbers, nothing fabricated", async () => {
    const store = await freshStore();
    const chatId = toChatId(-1);
    const memberId = toMemberId(100);
    getOrCreateChat(store, chatId);
    joinChecklist(store, chatId, memberId);
    recordCheckIn(store, chatId, memberId, "2024-01-01", "sober");
    recordCheckIn(store, chatId, memberId, "2024-01-02", "sober");

    const stats = fullStats(store, chatId, memberId);
    const text = formatProgress(stats);

    expect(text).toContain("Стрик: 2");
    expect(text).toContain("Трезвых дней: 2 из 2");
  });

  test("zero-history member -> zeros, not an error", () => {
    const text = formatProgress({
      chatId: "x",
      memberId: "y",
      streak: 0,
      antistreak: 0,
      longestStreak: 0,
      hasGraceToken: false,
      totalSoberDays: 0,
      totalDays: 0,
    });
    expect(text).toContain("Стрик: 0");
    expect(text).toContain("Заморозка: нет");
  });
});
