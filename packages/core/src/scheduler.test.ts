import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { joinChecklist } from "./checklist.ts";
import { getDay } from "./day.ts";
import { migrate } from "./migrate.ts";
import {
  dueIntentsForChat,
  isDeadlineDue,
  isReminderDue,
  scanDueChats,
  tick,
} from "./scheduler.ts";
import { SessionHub } from "./session.ts";
import { getOrCreateChat, updateSettings, type ChatSettings } from "./settings.ts";
import { openStore, type Store } from "./store.ts";

/** Shared temp DB harness — mirrors checkin.test.ts / day.test.ts pattern. */
function useMigratedStore() {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), "sobri-scheduler-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

const dueSettings: ChatSettings = {
  chatId: "chat-1",
  reminderTime: "09:00",
  deadlineTime: "21:00",
  timezone: "UTC",
  graceTokenN: 3,
};

describe("T21.1 — isReminderDue / isDeadlineDue (pure)", () => {
  test("reminder due exactly at reminderTime", () => {
    expect(isReminderDue(dueSettings, new Date("2026-07-22T09:00:00Z"))).toBe(
      true,
    );
  });

  test("reminder not due one minute off", () => {
    expect(isReminderDue(dueSettings, new Date("2026-07-22T09:01:00Z"))).toBe(
      false,
    );
  });

  test("deadline due exactly at deadlineTime", () => {
    expect(isDeadlineDue(dueSettings, new Date("2026-07-22T21:00:00Z"))).toBe(
      true,
    );
  });

  test("neither due when reminderTime/deadlineTime unset", () => {
    const unset: ChatSettings = { ...dueSettings, reminderTime: null, deadlineTime: null };
    expect(isReminderDue(unset, new Date("2026-07-22T09:00:00Z"))).toBe(false);
    expect(isDeadlineDue(unset, new Date("2026-07-22T21:00:00Z"))).toBe(false);
  });
});

describe("T21.2 — dueIntentsForChat (Day key association)", () => {
  test("reminder due -> one intent with today's Day key (same-calendar cycle)", () => {
    const intents = dueIntentsForChat(
      "chat-1",
      dueSettings,
      new Date("2026-07-22T09:00:00Z"),
    );
    expect(intents).toEqual([
      { chatId: "chat-1", kind: "reminder", dayKey: "2026-07-22" },
    ]);
  });

  test("neither due -> no intents", () => {
    const intents = dueIntentsForChat(
      "chat-1",
      dueSettings,
      new Date("2026-07-22T12:00:00Z"),
    );
    expect(intents).toEqual([]);
  });

  test("overnight Deadline: due at Deadline instant still keys to the Reminder's evening date", () => {
    const overnight: ChatSettings = {
      ...dueSettings,
      reminderTime: "22:00",
      deadlineTime: "06:00",
    };
    // Deadline fires the next clock morning (00:xx-06:00 window per ADR 0002).
    const intents = dueIntentsForChat(
      "chat-1",
      overnight,
      new Date("2026-07-23T06:00:00Z"),
    );
    expect(intents).toEqual([
      { chatId: "chat-1", kind: "deadline", dayKey: "2026-07-22" },
    ]);
  });
});

describe("T21.3 — scanDueChats (store-backed, read-only)", () => {
  const { freshStore } = useMigratedStore();

  test("only chats due at `now` appear in the scan", async () => {
    const store = await freshStore();
    getOrCreateChat(store, "chat-1");
    updateSettings(store, "chat-1", {
      reminderTime: "09:00",
      deadlineTime: "21:00",
      timezone: "UTC",
    });
    getOrCreateChat(store, "chat-2");
    updateSettings(store, "chat-2", {
      reminderTime: "10:00",
      deadlineTime: "22:00",
      timezone: "UTC",
    });

    const intents = scanDueChats(store, new Date("2026-07-22T09:00:00Z"));
    expect(intents).toEqual([
      { chatId: "chat-1", kind: "reminder", dayKey: "2026-07-22" },
    ]);
  });

  test("scan has no side effects — no Day rows created", async () => {
    const store = await freshStore();
    getOrCreateChat(store, "chat-1");
    updateSettings(store, "chat-1", {
      reminderTime: "09:00",
      timezone: "UTC",
    });

    scanDueChats(store, new Date("2026-07-22T09:00:00Z"));
    expect(getDay(store, "chat-1", "2026-07-22")).toBeNull();
  });
});

describe("T21.4 — tick: Reminder order (ensureOpenDay + Session wake)", () => {
  const { freshStore } = useMigratedStore();

  test("reminder due -> Day opened, Session woken", async () => {
    const store = await freshStore();
    getOrCreateChat(store, "chat-1");
    updateSettings(store, "chat-1", {
      reminderTime: "09:00",
      timezone: "UTC",
    });
    const hub = new SessionHub();

    const intents = tick(store, hub, new Date("2026-07-22T09:00:00Z"));

    expect(intents).toEqual([
      { chatId: "chat-1", kind: "reminder", dayKey: "2026-07-22" },
    ]);
    expect(getDay(store, "chat-1", "2026-07-22")?.status).toBe("open");
    expect(hub.size).toBe(1);
  });
});

describe("T21.4/T21.5 — tick: simultaneous reminder + deadline (edge case, unusual but not rejected by settings validation)", () => {
  const { freshStore } = useMigratedStore();

  test("reminderTime === deadlineTime: both intents processed in order, Day ends closed", async () => {
    const store = await freshStore();
    getOrCreateChat(store, "chat-1");
    updateSettings(store, "chat-1", {
      reminderTime: "21:00",
      deadlineTime: "21:00",
      timezone: "UTC",
    });
    joinChecklist(store, "chat-1", "member-1");
    const hub = new SessionHub();

    const intents = tick(store, hub, new Date("2026-07-22T21:00:00Z"));

    // Equal times trip computeDayKey's crossesMidnight branch
    // (deadlineTime <= reminderTime) — the resolved Day key is
    // yesterday's evening date, same as any other overnight cycle.
    expect(intents).toEqual([
      { chatId: "chat-1", kind: "reminder", dayKey: "2026-07-21" },
      { chatId: "chat-1", kind: "deadline", dayKey: "2026-07-21" },
    ]);
    // Reminder opens the Day, then Deadline (processed right after, same
    // tick) closes it — net result is closed, not left open.
    expect(getDay(store, "chat-1", "2026-07-21")?.status).toBe("closed");
    expect(hub.size).toBe(1);
  });
});

describe("T21.5 — tick: Deadline order (closeDayAtDeadline + Session wake), fake clock / overnight", () => {
  const { freshStore } = useMigratedStore();

  test("deadline due -> silent members auto-slipped, Day closed, Session woken", async () => {
    const store = await freshStore();
    getOrCreateChat(store, "chat-1");
    updateSettings(store, "chat-1", {
      reminderTime: "09:00",
      deadlineTime: "21:00",
      timezone: "UTC",
    });
    joinChecklist(store, "chat-1", "member-1");
    const hub = new SessionHub();

    const intents = tick(store, hub, new Date("2026-07-22T21:00:00Z"));

    expect(intents).toEqual([
      { chatId: "chat-1", kind: "deadline", dayKey: "2026-07-22" },
    ]);
    const day = getDay(store, "chat-1", "2026-07-22");
    expect(day?.status).toBe("closed");
    expect(hub.size).toBe(1);
  });

  test("overnight Deadline via fake clock: Day key stays the Reminder's evening date", async () => {
    const store = await freshStore();
    getOrCreateChat(store, "chat-1");
    updateSettings(store, "chat-1", {
      reminderTime: "22:00",
      deadlineTime: "06:00",
      timezone: "UTC",
    });
    joinChecklist(store, "chat-1", "member-1");
    const hub = new SessionHub();

    // Reminder opens the evening Day on 2026-07-22.
    tick(store, hub, new Date("2026-07-22T22:00:00Z"));
    // Deadline fires the next clock morning — still keys to 2026-07-22.
    const intents = tick(store, hub, new Date("2026-07-23T06:00:00Z"));

    expect(intents).toEqual([
      { chatId: "chat-1", kind: "deadline", dayKey: "2026-07-22" },
    ]);
    expect(getDay(store, "chat-1", "2026-07-22")?.status).toBe("closed");
  });
});
