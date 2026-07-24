import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  closeDayAtDeadline,
  computeDayKey,
  ensureOpenDay,
  getCheckIn,
  getOrCreateChat,
  isOnChecklist,
  migrate,
  openStore,
  REMINDER_SLIP_OPTION_ID,
  REMINDER_SOBER_OPTION_ID,
  updateSettings,
  type Store,
} from "@sobri/core";
import { handleButtonCheckIn, optionIdToCheckInIntent } from "./buttoncheckin.ts";
import { toChatId, toMemberId } from "./identity.ts";

function useMigratedStore() {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), "sobri-telegram-buttoncheckin-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

describe("T36.1 — optionIdToCheckInIntent", () => {
  test("maps the default Reminder buttons", () => {
    expect(optionIdToCheckInIntent(REMINDER_SOBER_OPTION_ID)).toBe("sober");
    expect(optionIdToCheckInIntent(REMINDER_SLIP_OPTION_ID)).toBe("slip");
  });

  test("anything else -> undefined", () => {
    expect(optionIdToCheckInIntent("bogus")).toBeUndefined();
  });
});

describe("T36.2 — handleButtonCheckIn, Day open", () => {
  const { freshStore } = useMigratedStore();

  test("new member joins+records sober, no reply needed", async () => {
    const store = await freshStore();
    const result = handleButtonCheckIn(store, {
      telegramChatId: -1,
      telegramUserId: 100,
      intent: "sober",
    });
    expect(result.reply).toBeNull();
    expect(isOnChecklist(store, toChatId(-1), toMemberId(100))).toBe(true);

    const settings = getOrCreateChat(store, toChatId(-1));
    const dayKey = computeDayKey(settings);
    expect(getCheckIn(store, toChatId(-1), toMemberId(100), dayKey)?.status).toBe(
      "sober",
    );
  });

  test("existing member records slip", async () => {
    const store = await freshStore();
    handleButtonCheckIn(store, {
      telegramChatId: -1,
      telegramUserId: 100,
      intent: "sober",
    });
    const result = handleButtonCheckIn(store, {
      telegramChatId: -1,
      telegramUserId: 100,
      intent: "slip",
    });
    expect(result.reply).toBeNull();

    const settings = getOrCreateChat(store, toChatId(-1));
    const dayKey = computeDayKey(settings);
    const checkIn = getCheckIn(store, toChatId(-1), toMemberId(100), dayKey);
    expect(checkIn?.status).not.toBe("sober");
  });
});

describe("T36.3 — handleButtonCheckIn, Day closed (late-fix path only)", () => {
  const { freshStore } = useMigratedStore();

  test("closed Day -> correctCheckIn used, never a fresh record", async () => {
    const store = await freshStore();
    const coreChatId = toChatId(-2);
    updateSettings(store, getOrCreateChat(store, coreChatId).chatId, {
      reminderTime: "21:00",
      deadlineTime: "09:00",
    });
    const dayKey = computeDayKey(getOrCreateChat(store, coreChatId));
    ensureOpenDay(store, coreChatId, dayKey);
    // Member checks in while open, then Deadline closes the Day.
    handleButtonCheckIn(store, {
      telegramChatId: -2,
      telegramUserId: 200,
      intent: "sober",
      now: new Date("2024-01-01T18:00:00Z"),
    });
    closeDayAtDeadline(store, coreChatId, dayKey);

    const result = handleButtonCheckIn(store, {
      telegramChatId: -2,
      telegramUserId: 200,
      intent: "slip",
    });
    expect(result.reply).not.toBeNull();

    const checkIn = getCheckIn(store, coreChatId, toMemberId(200), dayKey);
    expect(checkIn?.status).not.toBe("sober");
  });

  test("core rejection (late-fix window passed) surfaces as a reply, never throws", async () => {
    const store = await freshStore();
    const coreChatId = toChatId(-3);
    getOrCreateChat(store, coreChatId);
    const dayKey = computeDayKey(getOrCreateChat(store, coreChatId));
    ensureOpenDay(store, coreChatId, dayKey);
    closeDayAtDeadline(store, coreChatId, dayKey);

    // Never checked in while open, Day now closed, no prior CheckIn row
    // to correct -> core rejects; adapter must relay, not crash.
    expect(() =>
      handleButtonCheckIn(store, {
        telegramChatId: -3,
        telegramUserId: 300,
        intent: "sober",
      }),
    ).not.toThrow();

    const result = handleButtonCheckIn(store, {
      telegramChatId: -3,
      telegramUserId: 300,
      intent: "sober",
    });
    expect(typeof result.reply).toBe("string");
  });
});
