import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, openStore, type Store } from "@sobri/core";
import {
  formatSettingsView,
  handleSettingsCommand,
  parseSettingsUpdate,
} from "./settings.ts";
import { ensureChat } from "./identity.ts";

function useMigratedStore() {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), "sobri-telegram-settings-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

describe("T38.3 — parseSettingsUpdate", () => {
  test("blank args -> view", () => {
    expect(parseSettingsUpdate("")).toEqual({ kind: "view" });
    expect(parseSettingsUpdate("   ")).toEqual({ kind: "view" });
  });

  test("reminder/deadline HH:MM -> patch", () => {
    expect(parseSettingsUpdate("reminder 21:00")).toEqual({
      kind: "update",
      patch: { reminderTime: "21:00" },
    });
    expect(parseSettingsUpdate("deadline 09:00")).toEqual({
      kind: "update",
      patch: { deadlineTime: "09:00" },
    });
  });

  test('"off" clears reminder/deadline', () => {
    expect(parseSettingsUpdate("reminder off")).toEqual({
      kind: "update",
      patch: { reminderTime: null },
    });
  });

  test("tz -> patch", () => {
    expect(parseSettingsUpdate("tz Europe/Moscow")).toEqual({
      kind: "update",
      patch: { timezone: "Europe/Moscow" },
    });
  });

  test("n -> numeric patch", () => {
    expect(parseSettingsUpdate("n 5")).toEqual({
      kind: "update",
      patch: { graceTokenN: 5 },
    });
  });

  test("unknown field -> error", () => {
    const result = parseSettingsUpdate("bogus value");
    expect(result.kind).toBe("error");
  });

  test("known field with no value -> error", () => {
    const result = parseSettingsUpdate("tz");
    expect(result.kind).toBe("error");
  });

  test("T44.1 — character -> character kind, lowercased", () => {
    expect(parseSettingsUpdate("character PAN")).toEqual({
      kind: "character",
      characterId: "pan",
    });
  });
});

describe("T38.3 — formatSettingsView", () => {
  test("N default 3 visible, unset times shown as unset", async () => {
    const view = formatSettingsView({
      chatId: "x",
      reminderTime: null,
      deadlineTime: null,
      timezone: "UTC",
      graceTokenN: 3,
      character: "unset",
    });
    expect(view).toContain("N для заморозки: 3");
    expect(view).toContain("не задано");
  });

  test("T44.1/T44.2 — unset Character shows RU label + choose nudge", () => {
    const view = formatSettingsView({
      chatId: "x",
      reminderTime: null,
      deadlineTime: null,
      timezone: "UTC",
      graceTokenN: 3,
      character: "unset",
    });
    expect(view).toContain("Персонаж (Character): не выбран");
    expect(view).toContain("ещё не выбран");
  });

  test("T44.1 — chosen Character shows its RU code name", () => {
    const view = formatSettingsView({
      chatId: "x",
      reminderTime: null,
      deadlineTime: null,
      timezone: "UTC",
      graceTokenN: 3,
      character: "hestia",
    });
    expect(view).toContain("Персонаж (Character): Гестия");
  });
});

describe("T38.4/T38.5 — handleSettingsCommand", () => {
  const { freshStore } = useMigratedStore();

  test("unauthorized user is rejected, no settings leak", async () => {
    const store = await freshStore();
    const result = handleSettingsCommand(store, {
      telegramChatId: -1,
      isAuthorized: false,
      argsText: "",
    });
    expect(result.reply).not.toContain("заморозки");
    expect(result.reply.toLowerCase()).toContain("админ");
  });

  test("authorized admin sees current settings with N default 3", async () => {
    const store = await freshStore();
    const result = handleSettingsCommand(store, {
      telegramChatId: -2,
      isAuthorized: true,
      argsText: "",
    });
    expect(result.reply).toContain("N для заморозки: 3");
  });

  test("authorized admin can update and read back", async () => {
    const store = await freshStore();
    handleSettingsCommand(store, {
      telegramChatId: -3,
      isAuthorized: true,
      argsText: "reminder 21:00",
    });
    const settings = ensureChat(store, -3);
    expect(settings.reminderTime).toBe("21:00");
  });

  test("invalid update value surfaces core's InvalidSettingsError message, doesn't throw", async () => {
    const store = await freshStore();
    const result = handleSettingsCommand(store, {
      telegramChatId: -4,
      isAuthorized: true,
      argsText: "tz Not/AZone",
    });
    expect(result.reply).toContain("Не получилось");
  });

  test("T44.1/T44.6 — authorized admin can set Character, gets characterChanged for title sync", async () => {
    const store = await freshStore();
    const result = handleSettingsCommand(store, {
      telegramChatId: -5,
      isAuthorized: true,
      argsText: "character pan",
    });
    expect(result.characterChanged).toBe("pan");
    expect(result.reply).toContain("Персонаж (Character): Пан");

    const settings = ensureChat(store, -5);
    expect(settings.character).toBe("pan");
  });

  test("T44.6 — non-admin cannot set Character either", async () => {
    const store = await freshStore();
    const result = handleSettingsCommand(store, {
      telegramChatId: -6,
      isAuthorized: false,
      argsText: "character pan",
    });
    expect(result.characterChanged).toBeUndefined();
    const settings = ensureChat(store, -6);
    expect(settings.character).toBe("unset");
  });

  test("T44.1 — invalid Character id surfaces core's InvalidCharacterError, doesn't throw", async () => {
    const store = await freshStore();
    const result = handleSettingsCommand(store, {
      telegramChatId: -7,
      isAuthorized: true,
      argsText: "character zeus",
    });
    expect(result.reply).toContain("Не получилось");
    expect(result.characterChanged).toBeUndefined();
  });

  test("setting Character to unset does not request a title sync", async () => {
    const store = await freshStore();
    const result = handleSettingsCommand(store, {
      telegramChatId: -8,
      isAuthorized: true,
      argsText: "character unset",
    });
    expect(result.characterChanged).toBeUndefined();
  });
});
