import { describe, expect, test } from "bun:test";
import { getOrCreateChat, SessionHub, updateSettings } from "@sobri/core";
import { runSchedulerTick } from "./scheduler.ts";
import { createReminderMessageRegistry } from "./reminder.ts";
import { toChatId } from "./identity.ts";
import { fakeSender, useMigratedStore } from "./test-helpers.ts";

const { freshStore } = useMigratedStore("scheduler");

describe("T41.1/T41.2 — runSchedulerTick, Reminder", () => {
  test("due Reminder -> postReminder called for the mapped chat", async () => {
    const store = await freshStore();
    const coreChatId = toChatId(-100);
    getOrCreateChat(store, coreChatId);
    updateSettings(store, coreChatId, {
      reminderTime: "21:00",
      deadlineTime: "09:00",
      timezone: "UTC",
    });

    const sender = fakeSender();
    const hub = new SessionHub();
    const now = new Date("2024-01-01T21:00:00.000Z");

    const processed = await runSchedulerTick(
      {
        store,
        hub,
        sender,
        reminderRegistry: createReminderMessageRegistry(),
        now: () => now,
      },
      new Set(),
    );

    expect(processed).toHaveLength(1);
    expect(processed[0]?.kind).toBe("reminder");
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.[0]).toBe(-100);
  });
});

describe("T41.3 — runSchedulerTick, Deadline", () => {
  test("due Deadline -> postDaySummary called for the mapped chat", async () => {
    const store = await freshStore();
    const coreChatId = toChatId(-200);
    getOrCreateChat(store, coreChatId);
    updateSettings(store, coreChatId, {
      reminderTime: "21:00",
      deadlineTime: "09:00",
      timezone: "UTC",
    });

    const sender = fakeSender();
    const hub = new SessionHub();
    const now = new Date("2024-01-01T09:00:00.000Z");

    const processed = await runSchedulerTick(
      {
        store,
        hub,
        sender,
        reminderRegistry: createReminderMessageRegistry(),
        now: () => now,
      },
      new Set(),
    );

    expect(processed).toHaveLength(1);
    expect(processed[0]?.kind).toBe("deadline");
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.[0]).toBe(-200);
  });
});

describe("T41.4 — dedup guard", () => {
  test("same due minute ticked twice does not double-post", async () => {
    const store = await freshStore();
    const coreChatId = toChatId(-300);
    getOrCreateChat(store, coreChatId);
    updateSettings(store, coreChatId, {
      reminderTime: "21:00",
      deadlineTime: "09:00",
      timezone: "UTC",
    });

    const sender = fakeSender();
    const hub = new SessionHub();
    const now = new Date("2024-01-01T21:00:00.000Z");
    const fired = new Set<string>();
    const deps = {
      store,
      hub,
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      now: () => now,
    };

    const first = await runSchedulerTick(deps, fired);
    const second = await runSchedulerTick(deps, fired);

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
    expect(sender.sent).toHaveLength(1);
  });

  test("a new due minute for the same chat still posts (different dayKey/time -> different key)", async () => {
    const store = await freshStore();
    const coreChatId = toChatId(-400);
    getOrCreateChat(store, coreChatId);
    updateSettings(store, coreChatId, {
      reminderTime: "21:00",
      deadlineTime: "09:00",
      timezone: "UTC",
    });

    const sender = fakeSender();
    const hub = new SessionHub();
    const fired = new Set<string>();

    await runSchedulerTick(
      {
        store,
        hub,
        sender,
        reminderRegistry: createReminderMessageRegistry(),
        now: () => new Date("2024-01-01T21:00:00.000Z"),
      },
      fired,
    );
    // Deadline the next morning is a distinct chatId:kind:dayKey key.
    await runSchedulerTick(
      {
        store,
        hub,
        sender,
        reminderRegistry: createReminderMessageRegistry(),
        now: () => new Date("2024-01-02T09:00:00.000Z"),
      },
      fired,
    );

    expect(sender.sent).toHaveLength(2);
  });
});

describe("T41.5 — no due chats -> no I/O", () => {
  test("nothing due -> empty processed, nothing sent", async () => {
    const store = await freshStore();
    const coreChatId = toChatId(-500);
    getOrCreateChat(store, coreChatId);
    updateSettings(store, coreChatId, {
      reminderTime: "21:00",
      deadlineTime: "09:00",
      timezone: "UTC",
    });

    const sender = fakeSender();
    const hub = new SessionHub();
    const processed = await runSchedulerTick(
      {
        store,
        hub,
        sender,
        reminderRegistry: createReminderMessageRegistry(),
        now: () => new Date("2024-01-01T15:00:00.000Z"),
      },
      new Set(),
    );

    expect(processed).toHaveLength(0);
    expect(sender.sent).toHaveLength(0);
  });
});
