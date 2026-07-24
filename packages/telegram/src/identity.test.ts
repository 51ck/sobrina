import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, openStore, type Store } from "@sobri/core";
import { ensureChat, fromChatId, toChatId, toMemberId } from "./identity.ts";

function useMigratedStore() {
  let dir: string;
  let store: Store | undefined;

  afterEach(() => {
    store?.close();
    store = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function freshStore(): Promise<Store> {
    dir = mkdtempSync(join(tmpdir(), "sobri-telegram-identity-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

describe("T31.1 — toChatId / toMemberId", () => {
  test("stable string mapping, namespaced by kind", () => {
    expect(toChatId(-100123456789)).toBe("tg:chat:-100123456789");
    expect(toMemberId(123456789)).toBe("tg:user:123456789");
  });

  test("same Telegram id maps to the same core id every call", () => {
    expect(toChatId(42)).toBe(toChatId(42));
    expect(toMemberId(42)).toBe(toMemberId(42));
  });

  test("chat and user namespaces stay distinct even for the same numeric id", () => {
    expect(toChatId(42)).not.toBe(toMemberId(42));
  });
});

describe("fromChatId — inverse of toChatId", () => {
  test("round-trips through toChatId", () => {
    expect(fromChatId(toChatId(-100123456789))).toBe(-100123456789);
    expect(fromChatId(toChatId(42))).toBe(42);
  });

  test("rejects a non-chat core id", () => {
    expect(() => fromChatId("tg:user:42")).toThrow();
    expect(() => fromChatId("not-a-core-id")).toThrow();
  });
});

describe("T31.2 / T31.3 — ensureChat", () => {
  const { freshStore } = useMigratedStore();

  test("creates the core chat on first sight", async () => {
    const store = await freshStore();
    const settings = ensureChat(store, -100111);
    expect(settings.chatId).toBe("tg:chat:-100111");
  });

  test("same Telegram chat id maps to the same core chat across calls", async () => {
    const store = await freshStore();
    const first = ensureChat(store, -100222);
    const second = ensureChat(store, -100222);
    expect(second.chatId).toBe(first.chatId);

    const rows = store.db
      .query("SELECT COUNT(*) AS n FROM chats WHERE id = ?")
      .get("tg:chat:-100222") as { n: number };
    expect(rows.n).toBe(1);
  });

  test("different Telegram chats stay isolated (no cross-chat leakage)", async () => {
    const store = await freshStore();
    const chatA = ensureChat(store, -100333);
    const chatB = ensureChat(store, -100444);
    expect(chatA.chatId).not.toBe(chatB.chatId);

    const rows = store.db.query("SELECT id FROM chats ORDER BY id").all() as {
      id: string;
    }[];
    expect(rows.map((r) => r.id)).toEqual(["tg:chat:-100333", "tg:chat:-100444"]);
  });
});
