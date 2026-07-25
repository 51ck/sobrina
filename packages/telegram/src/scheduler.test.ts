import { describe, expect, test } from "bun:test";
import {
  getOrCreateChat,
  REMINDER_FALLBACK_TEXT,
  SessionHub,
  updateSettings,
} from "@sobri/core";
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

describe("T56.1 — runSchedulerTick posts the injected Reminder turn", () => {
  test("the agent turn's text reaches the chat, and the wake it ran for is the due one", async () => {
    const store = await freshStore();
    const coreChatId = toChatId(-150);
    getOrCreateChat(store, coreChatId);
    updateSettings(store, coreChatId, {
      reminderTime: "21:00",
      deadlineTime: "09:00",
      timezone: "UTC",
    });

    const sender = fakeSender();
    const seen: string[] = [];
    await runSchedulerTick(
      {
        store,
        hub: new SessionHub(),
        sender,
        reminderRegistry: createReminderMessageRegistry(),
        now: () => new Date("2024-01-01T21:00:00.000Z"),
        runReminderTurn: async (intent) => {
          seen.push(intent.dayKey);
          return { text: "Голос Собри.", askWithOptions: undefined };
        },
      },
      new Set(),
    );

    expect(seen).toEqual(["2024-01-01"]);
    expect(sender.sent[0]?.[1]).toBe("Голос Собри.");
  });
});

describe("T56.1 — a failed Reminder turn still posts a Reminder", () => {
  test("turn throws -> core's fallback text is posted, not nothing", async () => {
    const store = await freshStore();
    const coreChatId = toChatId(-160);
    getOrCreateChat(store, coreChatId);
    updateSettings(store, coreChatId, {
      reminderTime: "21:00",
      deadlineTime: "09:00",
      timezone: "UTC",
    });

    const sender = fakeSender();
    const processed = await runSchedulerTick(
      {
        store,
        hub: new SessionHub(),
        sender,
        reminderRegistry: createReminderMessageRegistry(),
        now: () => new Date("2024-01-01T21:00:00.000Z"),
        runReminderTurn: () => Promise.reject(new Error("model exploded")),
      },
      new Set(),
    );

    expect(processed).toHaveLength(1);
    expect(sender.sent[0]?.[1]).toBe(REMINDER_FALLBACK_TEXT);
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

describe("T57.1 — runSchedulerTick posts the injected Summary turn", () => {
  test("agent Summary text is posted; a failing turn falls back to core's factual one", async () => {
    const store = await freshStore();
    const coreChatId = toChatId(-260);
    getOrCreateChat(store, coreChatId);
    updateSettings(store, coreChatId, {
      reminderTime: "21:00",
      deadlineTime: "09:00",
      timezone: "UTC",
    });

    const sender = fakeSender();
    const deps = {
      store,
      hub: new SessionHub(),
      sender,
      reminderRegistry: createReminderMessageRegistry(),
      now: () => new Date("2024-01-01T09:00:00.000Z"),
    };

    await runSchedulerTick(
      { ...deps, runSummaryTurn: async () => ({ text: "Сводка голосом Собри." }) },
      new Set(),
    );
    expect(sender.sent[0]?.[1]).toBe("Сводка голосом Собри.");

    await runSchedulerTick(
      {
        ...deps,
        now: () => new Date("2024-01-02T09:00:00.000Z"),
        runSummaryTurn: () => Promise.reject(new Error("model exploded")),
      },
      new Set(),
    );
    // Core's plain Summary for an empty Checklist, not adapter copy.
    expect(sender.sent[1]?.[1]).toBe("Сегодня в Чек-листе никого не было.");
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
