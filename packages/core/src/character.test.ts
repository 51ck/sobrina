import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CHARACTER_CATALOG,
  InvalidCharacterError,
  getCharacter,
  setCharacter,
} from "./character.ts";
import { migrate } from "./migrate.ts";
import { getOrCreateChat, getSettings } from "./settings.ts";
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
    dir = mkdtempSync(join(tmpdir(), "sobri-character-"));
    const path = join(dir, "test.db");
    const s = await openStore(path);
    migrate(s);
    store = s;
    return s;
  }

  return { freshStore };
}

describe("T25.3 — new chat defaults to unset", () => {
  const { freshStore } = useMigratedStore();

  test("getCharacter on a brand-new chat returns unset", async () => {
    const store = await freshStore();
    expect(getCharacter(store, "chat-1")).toBe("unset");
  });
});

describe("T25.2/T25.4 — setCharacter (catalog validation + round-trip)", () => {
  const { freshStore } = useMigratedStore();

  for (const id of CHARACTER_CATALOG) {
    test(`sets and reads back "${id}"`, async () => {
      const store = await freshStore();
      const result = setCharacter(store, "chat-1", id);
      expect(result).toBe(id);
      expect(getCharacter(store, "chat-1")).toBe(id);
    });
  }

  test("rejects an unknown Character id", async () => {
    const store = await freshStore();
    expect(() => setCharacter(store, "chat-1", "zeus")).toThrow(
      InvalidCharacterError,
    );
  });

  test("a rejected set does not change the stored value", async () => {
    const store = await freshStore();
    setCharacter(store, "chat-1", "apollo");
    expect(() => setCharacter(store, "chat-1", "zeus")).toThrow();
    expect(getCharacter(store, "chat-1")).toBe("apollo");
  });

  test("setCharacter accepts explicit unset (e.g. an admin reset)", async () => {
    const store = await freshStore();
    setCharacter(store, "chat-1", "hestia");
    setCharacter(store, "chat-1", "unset");
    expect(getCharacter(store, "chat-1")).toBe("unset");
  });
});

describe("T25.5 — Character exposed on settings get", () => {
  const { freshStore } = useMigratedStore();

  test("getOrCreateChat / getSettings surface the live character value", async () => {
    const store = await freshStore();
    getOrCreateChat(store, "chat-1");
    expect(getSettings(store, "chat-1").character).toBe("unset");

    setCharacter(store, "chat-1", "pan");
    expect(getSettings(store, "chat-1").character).toBe("pan");
  });
});
