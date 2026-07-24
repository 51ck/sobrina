import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isOnChecklist, listChecklist, migrate, openStore, type Store } from "@sobri/core";
import { handleJoin, handleLeave, handleRemove } from "./checklist.ts";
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
    dir = mkdtempSync(join(tmpdir(), "sobri-telegram-checklist-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

describe("T39.2 — handleJoin", () => {
  const { freshStore } = useMigratedStore();

  test("joins the Checklist via bridged ids", async () => {
    const store = await freshStore();
    handleJoin(store, -1, 100);
    expect(isOnChecklist(store, toChatId(-1), toMemberId(100))).toBe(true);
  });

  test("join is idempotent — no duplicate membership", async () => {
    const store = await freshStore();
    handleJoin(store, -1, 100);
    handleJoin(store, -1, 100);
    const members = listChecklist(store, toChatId(-1));
    expect(members).toHaveLength(1);
  });
});

describe("T39.2 — handleLeave", () => {
  const { freshStore } = useMigratedStore();

  test("leaves the Checklist", async () => {
    const store = await freshStore();
    handleJoin(store, -1, 100);
    handleLeave(store, -1, 100);
    expect(isOnChecklist(store, toChatId(-1), toMemberId(100))).toBe(false);
  });

  test("leave when never joined is a safe no-op (core contract T12.5)", async () => {
    const store = await freshStore();
    expect(() => handleLeave(store, -1, 999)).not.toThrow();
    expect(isOnChecklist(store, toChatId(-1), toMemberId(999))).toBe(false);
  });
});

describe("T39.3 — handleRemove", () => {
  const { freshStore } = useMigratedStore();

  test("unauthorized caller is rejected, membership untouched", async () => {
    const store = await freshStore();
    handleJoin(store, -1, 100);
    const result = handleRemove(store, {
      telegramChatId: -1,
      isAuthorized: false,
      targetTelegramUserId: 100,
    });
    expect(result.reply.toLowerCase()).toContain("админ");
    expect(isOnChecklist(store, toChatId(-1), toMemberId(100))).toBe(true);
  });

  test("no reply target -> usage error, no core call", async () => {
    const store = await freshStore();
    const result = handleRemove(store, {
      telegramChatId: -1,
      isAuthorized: true,
      targetTelegramUserId: undefined,
    });
    expect(result.reply).toContain("/remove");
  });

  test("authorized admin removes the replied-to member", async () => {
    const store = await freshStore();
    handleJoin(store, -1, 100);
    const result = handleRemove(store, {
      telegramChatId: -1,
      isAuthorized: true,
      targetTelegramUserId: 100,
    });
    expect(result.reply).toContain("Готово");
    expect(isOnChecklist(store, toChatId(-1), toMemberId(100))).toBe(false);
  });
});
