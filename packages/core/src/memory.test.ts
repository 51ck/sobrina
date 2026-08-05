/**
 * Memory store verbs (T63.7). See
 * .scratch/memory/issues/01-memory-schema-store-verbs.md.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  appendDiaryNote,
  getChatProfile,
  getMemberProfile,
  listRecentDiaryDays,
  readDiaryDay,
  readDiaryRange,
  replaceDiaryDay,
  resetChatMemoryLocksForTests,
  withChatMemoryLock,
  writeChatProfile,
  writeMemberProfile,
} from "./memory.ts";
import { useMigratedStore } from "./test-helpers.ts";

describe("T63.4 — Profile read/write", () => {
  const { freshStore } = useMigratedStore("memory-profile");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("Member Profile is reachable from two chats; Chat Profile is not", async () => {
    const store = await freshStore();
    await writeMemberProfile(store, "chat-a", "member-1", "Серёга, на ты");
    await writeChatProfile(store, "chat-a", "шутят про баню");
    await writeChatProfile(store, "chat-b", "тихий чат");

    expect(getMemberProfile(store, "member-1")?.body).toBe("Серёга, на ты");
    // Same member profile, no matter which chat the write locked on.
    expect(getChatProfile(store, "chat-a")?.body).toBe("шутят про баню");
    expect(getChatProfile(store, "chat-b")?.body).toBe("тихий чат");
    expect(getChatProfile(store, "chat-a")?.body).not.toBe(
      getChatProfile(store, "chat-b")?.body,
    );
  });

  test("body_chars tracks body.length; revision bumps on rewrite", async () => {
    const store = await freshStore();
    const first = await writeMemberProfile(
      store,
      "chat-1",
      "m1",
      "абв",
    );
    expect(first.bodyChars).toBe(3);
    expect(first.revision).toBe(1);
    const second = await writeMemberProfile(
      store,
      "chat-1",
      "m1",
      "абвгд",
      { source: "sess-1" },
    );
    expect(second.bodyChars).toBe(5);
    expect(second.revision).toBe(2);
    expect(second.source).toBe("sess-1");
  });
});

describe("T63.5 — Diary verbs", () => {
  const { freshStore } = useMigratedStore("memory-diary");

  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("append ordering and seq monotonicity", async () => {
    const store = await freshStore();
    const a = await appendDiaryNote(store, "chat-1", "2026-08-01", "утро");
    const b = await appendDiaryNote(store, "chat-1", "2026-08-01", "вечер");
    expect(a.seq).toBe(1);
    expect(b.seq).toBe(2);
    expect(readDiaryDay(store, "chat-1", "2026-08-01").map((n) => n.body)).toEqual([
      "утро",
      "вечер",
    ]);
  });

  test("source idempotency replaces the writer's own note, not others", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-1", "2026-08-01", "a", {
      source: "sess-a",
    });
    await appendDiaryNote(store, "chat-1", "2026-08-01", "b", {
      source: "sess-b",
    });
    const again = await appendDiaryNote(store, "chat-1", "2026-08-01", "a2", {
      source: "sess-a",
    });
    expect(again.seq).toBe(1);
    expect(again.body).toBe("a2");
    expect(readDiaryDay(store, "chat-1", "2026-08-01").map((n) => n.body)).toEqual([
      "a2",
      "b",
    ]);
  });

  test("replace-day touches only that Day", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-1", "2026-08-01", "keep-me");
    await appendDiaryNote(store, "chat-1", "2026-08-02", "old-1");
    await appendDiaryNote(store, "chat-1", "2026-08-02", "old-2");
    await replaceDiaryDay(store, "chat-1", "2026-08-02", [
      { body: "compacted" },
    ]);
    expect(readDiaryDay(store, "chat-1", "2026-08-01").map((n) => n.body)).toEqual([
      "keep-me",
    ]);
    expect(readDiaryDay(store, "chat-1", "2026-08-02").map((n) => n.body)).toEqual([
      "compacted",
    ]);
  });

  test("last-N ordering is newest Day first", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-1", "2026-08-01", "d1");
    await appendDiaryNote(store, "chat-1", "2026-08-03", "d3");
    await appendDiaryNote(store, "chat-1", "2026-08-02", "d2");
    const recent = listRecentDiaryDays(store, "chat-1", 2);
    expect(recent.map((d) => d.dayKey)).toEqual(["2026-08-03", "2026-08-02"]);
  });

  test("range boundaries are inclusive", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-1", "2026-08-01", "a");
    await appendDiaryNote(store, "chat-1", "2026-08-02", "b");
    await appendDiaryNote(store, "chat-1", "2026-08-03", "c");
    const range = readDiaryRange(store, "chat-1", "2026-08-01", "2026-08-02");
    expect(range.map((d) => d.dayKey)).toEqual(["2026-08-02", "2026-08-01"]);
  });

  test("a chat's Diary is never reachable from another chat", async () => {
    const store = await freshStore();
    await appendDiaryNote(store, "chat-a", "2026-08-01", "secret");
    expect(readDiaryDay(store, "chat-b", "2026-08-01")).toEqual([]);
    expect(listRecentDiaryDays(store, "chat-b", 5)).toEqual([]);
  });

  test("append in a chat with no days row does not throw", async () => {
    const store = await freshStore();
    // No ensureOpenDay — memory must never open a ledger Day.
    const note = await appendDiaryNote(
      store,
      "chat-lonely",
      "2026-08-05",
      "closed with no check-in",
    );
    expect(note.seq).toBe(1);
    const days = store.db
      .query("SELECT COUNT(*) AS n FROM days WHERE chat_id = ?")
      .get("chat-lonely") as { n: number };
    expect(days.n).toBe(0);
  });
});

describe("T63.6 — withChatMemoryLock", () => {
  afterEach(() => {
    resetChatMemoryLocksForTests();
  });

  test("writes for one chat run one at a time", async () => {
    const order: number[] = [];
    const slow = withChatMemoryLock("chat-lock", async () => {
      order.push(1);
      await new Promise((r) => setTimeout(r, 30));
      order.push(2);
      return "a";
    });
    const fast = withChatMemoryLock("chat-lock", async () => {
      order.push(3);
      return "b";
    });
    await Promise.all([slow, fast]);
    expect(order).toEqual([1, 2, 3]);
  });

  test("two chats' memory writes run concurrently", async () => {
    let releaseA!: () => void;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const started: string[] = [];

    const a = withChatMemoryLock("chat-a", async () => {
      started.push("a");
      await gateA;
      return "a";
    });
    // Give chat-a a tick to claim its lock and park on the gate.
    await new Promise((r) => setTimeout(r, 5));
    const b = withChatMemoryLock("chat-b", async () => {
      started.push("b");
      return "b";
    });
    await expect(b).resolves.toBe("b");
    expect(started).toContain("b");
    releaseA();
    await a;
  });
});
