import { describe, expect, test } from "bun:test";
import {
  CHARACTER_CODE_NAMES,
  requiresCharacterChoice,
  syncAdminTitle,
} from "./character.ts";

describe("T44.2 — requiresCharacterChoice", () => {
  test("unset requires a choice", () => {
    expect(requiresCharacterChoice("unset")).toBe(true);
  });

  test("any real face does not require a choice", () => {
    expect(requiresCharacterChoice("pan")).toBe(false);
    expect(requiresCharacterChoice("artemis")).toBe(false);
    expect(requiresCharacterChoice("apollo")).toBe(false);
    expect(requiresCharacterChoice("hestia")).toBe(false);
  });
});

describe("T44.3 — CHARACTER_CODE_NAMES", () => {
  test("RU code names for the closed catalog", () => {
    expect(CHARACTER_CODE_NAMES).toEqual({
      pan: "Пан",
      artemis: "Артемида",
      apollo: "Аполлон",
      hestia: "Гестия",
    });
  });
});

describe("T44.3/T44.4 — syncAdminTitle", () => {
  test("success -> ok true, calls with the RU code name", async () => {
    const calls: unknown[][] = [];
    const api = {
      async setChatAdministratorCustomTitle(
        chatId: number | string,
        userId: number,
        customTitle: string,
      ) {
        calls.push([chatId, userId, customTitle]);
        return true as const;
      },
    };
    const result = await syncAdminTitle(api, -1, 999, "pan");
    expect(result).toEqual({ ok: true });
    expect(calls[0]).toEqual([-1, 999, "Пан"]);
  });

  test("failure -> soft-fail ok:false, never throws", async () => {
    const api = {
      async setChatAdministratorCustomTitle() {
        throw new Error("bot is not an administrator");
      },
    };
    const result = await syncAdminTitle(api, -1, 999, "hestia");
    expect(result).toEqual({
      ok: false,
      reason: "bot is not an administrator",
    });
  });
});
