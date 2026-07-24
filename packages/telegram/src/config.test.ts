import { describe, expect, test } from "bun:test";
import {
  loadTelegramConfig,
  MissingTelegramEnvError,
  parseAdminIds,
} from "./config.ts";

describe("T30.1 — loadTelegramConfig", () => {
  test("reads TELEGRAM_BOT_TOKEN and defaults adminIds to empty", () => {
    const config = loadTelegramConfig({ TELEGRAM_BOT_TOKEN: "abc:123" });
    expect(config.botToken).toBe("abc:123");
    expect(config.adminIds.size).toBe(0);
  });

  test("throws MissingTelegramEnvError when TELEGRAM_BOT_TOKEN is missing or blank", () => {
    expect(() => loadTelegramConfig({})).toThrow(MissingTelegramEnvError);
    expect(() => loadTelegramConfig({ TELEGRAM_BOT_TOKEN: "  " })).toThrow(
      MissingTelegramEnvError,
    );
  });
});

describe("T38.2 — parseAdminIds", () => {
  test("blank or unset -> empty set", () => {
    expect(parseAdminIds(undefined).size).toBe(0);
    expect(parseAdminIds("").size).toBe(0);
    expect(parseAdminIds("   ").size).toBe(0);
  });

  test("parses a comma-separated list, trimming whitespace", () => {
    const ids = parseAdminIds("111, 222 ,333");
    expect([...ids].sort()).toEqual([111, 222, 333]);
  });

  test("drops non-numeric entries instead of failing the whole list", () => {
    const ids = parseAdminIds("111,not-a-number,333");
    expect([...ids].sort()).toEqual([111, 333]);
  });

  test("loadTelegramConfig wires TELEGRAM_BOT_ADMIN_IDS through", () => {
    const config = loadTelegramConfig({
      TELEGRAM_BOT_TOKEN: "abc:123",
      TELEGRAM_BOT_ADMIN_IDS: "1,2,3",
    });
    expect([...config.adminIds].sort()).toEqual([1, 2, 3]);
  });
});
