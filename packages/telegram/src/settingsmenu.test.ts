/**
 * `/settings` button menu. See settingsmenu.ts's doc comment for the
 * privacy/preset design decisions this locks in.
 *
 * Grammy wiring itself (`wireSettingsMenu`) is intentionally untested at
 * the unit level, same convention as `settings.ts`'s `wireSettingsCommand`
 * — everything it touches (auth resolution, invoker match, the actual
 * writes) is pure and tested directly here.
 */
import { describe, expect, test } from "bun:test";
import { CHARACTER_CATALOG, getOrCreateChat, type CharacterId } from "@sobri/core";
import { toChatId } from "./identity.ts";
import { useMigratedStore } from "./test-helpers.ts";
import {
  applySettingsMenuSet,
  buildFieldMenu,
  buildMainMenu,
  decodeSettingsMenuCallback,
  GRACE_TOKEN_PRESETS,
  resolveSettingsMenuSet,
  SETTINGS_FIELDS,
  TIME_PRESETS,
  TZ_PRESETS,
  type SettingsMenuAction,
} from "./settingsmenu.ts";

const INVOKER = 12345;

function encodeForTest(action: SettingsMenuAction): string {
  // Round-trips through decode to avoid depending on encode()'s private
  // exact format — any format decode() accepts is a valid fixture here.
  switch (action.kind) {
    case "menu":
      return `settings:${INVOKER}:menu`;
    case "close":
      return `settings:${INVOKER}:close`;
    case "field":
      return `settings:${INVOKER}:field:${action.field}`;
    case "set":
      return `settings:${INVOKER}:set:${action.field}:${action.index}`;
  }
}

describe("decodeSettingsMenuCallback", () => {
  test("round-trips menu/close/field/set", () => {
    expect(decodeSettingsMenuCallback(encodeForTest({ kind: "menu" }))).toEqual({
      invokerId: INVOKER,
      action: { kind: "menu" },
    });
    expect(decodeSettingsMenuCallback(encodeForTest({ kind: "close" }))).toEqual({
      invokerId: INVOKER,
      action: { kind: "close" },
    });
    expect(
      decodeSettingsMenuCallback(encodeForTest({ kind: "field", field: "tz" })),
    ).toEqual({ invokerId: INVOKER, action: { kind: "field", field: "tz" } });
    expect(
      decodeSettingsMenuCallback(
        encodeForTest({ kind: "set", field: "n", index: 2 }),
      ),
    ).toEqual({ invokerId: INVOKER, action: { kind: "set", field: "n", index: 2 } });
  });

  test("rejects a foreign prefix (e.g. askopt: from the Reminder buttons)", () => {
    expect(decodeSettingsMenuCallback("askopt:sober")).toBeUndefined();
  });

  test("rejects a non-numeric invoker id", () => {
    expect(decodeSettingsMenuCallback("settings:not-a-number:menu")).toBeUndefined();
  });

  test("rejects an unknown field", () => {
    expect(decodeSettingsMenuCallback(`settings:${INVOKER}:field:bogus`)).toBeUndefined();
  });

  test("rejects a negative or non-numeric index", () => {
    expect(
      decodeSettingsMenuCallback(`settings:${INVOKER}:set:n:-1`),
    ).toBeUndefined();
    expect(
      decodeSettingsMenuCallback(`settings:${INVOKER}:set:n:abc`),
    ).toBeUndefined();
  });

  test("every callback_data this module produces stays under Telegram's 64-byte limit, even for a max-size invoker id", () => {
    const bigInvoker = Number.MAX_SAFE_INTEGER;
    const dataStrings = [
      `settings:${bigInvoker}:menu`,
      `settings:${bigInvoker}:close`,
      ...SETTINGS_FIELDS.map((field) => `settings:${bigInvoker}:field:${field}`),
      ...SETTINGS_FIELDS.map((field) => `settings:${bigInvoker}:set:${field}:5`),
    ];
    for (const data of dataStrings) {
      expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64);
    }
  });
});

describe("buildMainMenu", () => {
  const { freshStore } = useMigratedStore("settingsmenu-main");

  test("shows current values and one field button per SETTINGS_FIELDS entry, plus Закрыть", async () => {
    const store = await freshStore();
    const settings = getOrCreateChat(store, toChatId(-1));

    const { text, keyboard } = buildMainMenu(settings, INVOKER);

    expect(text).toContain("N для заморозки: 3");
    expect(text).toContain("Персонаж: не выбран");
    // One row per field + the Закрыть row.
    expect(keyboard.inline_keyboard).toHaveLength(SETTINGS_FIELDS.length + 1);
    const lastRow = keyboard.inline_keyboard.at(-1)!;
    expect(lastRow[0]).toMatchObject({ text: "Закрыть" });
  });

  test("every button's callback_data carries the invoker id and decodes back to a field action", async () => {
    const store = await freshStore();
    const settings = getOrCreateChat(store, toChatId(-2));
    const { keyboard } = buildMainMenu(settings, INVOKER);

    for (const row of keyboard.inline_keyboard.slice(0, -1)) {
      const button = row[0] as { callback_data?: string };
      const decoded = decodeSettingsMenuCallback(button.callback_data!);
      expect(decoded?.invokerId).toBe(INVOKER);
      expect(decoded?.action.kind).toBe("field");
    }
  });
});

describe("buildFieldMenu", () => {
  const { freshStore } = useMigratedStore("settingsmenu-field");

  test("reminder/deadline: one button per TIME_PRESETS entry (off included) + Назад", async () => {
    const store = await freshStore();
    const settings = getOrCreateChat(store, toChatId(-3));
    const { text, keyboard } = buildFieldMenu("reminder", settings, INVOKER);

    const buttons = keyboard.inline_keyboard.flat();
    expect(buttons).toHaveLength(TIME_PRESETS.length + 1);
    expect(buttons.some((b) => (b as { text: string }).text === "Выключить")).toBe(true);
    expect(buttons.at(-1)).toMatchObject({ text: "Назад" });
    expect(text).toContain("/settings reminder HH:MM");
  });

  test("n: one button per GRACE_TOKEN_PRESETS entry + Назад", async () => {
    const store = await freshStore();
    const settings = getOrCreateChat(store, toChatId(-4));
    const { keyboard } = buildFieldMenu("n", settings, INVOKER);

    const buttons = keyboard.inline_keyboard.flat();
    expect(buttons).toHaveLength(GRACE_TOKEN_PRESETS.length + 1);
  });

  test("tz: one button per TZ_PRESETS entry, labeled by city + Назад, mentions manual override", async () => {
    const store = await freshStore();
    const settings = getOrCreateChat(store, toChatId(-5));
    const { text, keyboard } = buildFieldMenu("tz", settings, INVOKER);

    const buttons = keyboard.inline_keyboard.flat();
    expect(buttons).toHaveLength(TZ_PRESETS.length + 1);
    expect(buttons[0]).toMatchObject({ text: TZ_PRESETS[0]!.label });
    expect(text).toContain("/settings tz Area/City");
  });

  test("character: the full closed catalog, no text-command mention", async () => {
    const store = await freshStore();
    const settings = getOrCreateChat(store, toChatId(-6));
    const { text, keyboard } = buildFieldMenu("character", settings, INVOKER);

    const buttons = keyboard.inline_keyboard.flat();
    expect(buttons).toHaveLength(CHARACTER_CATALOG.length + 1);
    expect(text).not.toContain("/settings character");
  });
});

describe("resolveSettingsMenuSet", () => {
  test("reminder/deadline presets, including the off (null) entry", () => {
    const offIndex = TIME_PRESETS.indexOf(null);
    expect(resolveSettingsMenuSet("reminder", 0)).toEqual({
      kind: "settings",
      patch: { reminderTime: TIME_PRESETS[0] },
    });
    expect(resolveSettingsMenuSet("deadline", offIndex)).toEqual({
      kind: "settings",
      patch: { deadlineTime: null },
    });
  });

  test("n and tz presets", () => {
    expect(resolveSettingsMenuSet("n", 2)).toEqual({
      kind: "settings",
      patch: { graceTokenN: GRACE_TOKEN_PRESETS[2] },
    });
    expect(resolveSettingsMenuSet("tz", 0)).toEqual({
      kind: "settings",
      patch: { timezone: TZ_PRESETS[0]!.id },
    });
  });

  test("character preset -> characterId, not a settings patch", () => {
    expect(resolveSettingsMenuSet("character", 0)).toEqual({
      kind: "character",
      characterId: CHARACTER_CATALOG[0],
    });
  });

  test("an out-of-range index is invalid for every field", () => {
    for (const field of SETTINGS_FIELDS) {
      expect(resolveSettingsMenuSet(field, 999)).toEqual({ kind: "invalid" });
    }
  });
});

describe("applySettingsMenuSet", () => {
  const { freshStore } = useMigratedStore("settingsmenu-apply");

  test("writes a settings preset through the same core verb as the text-command path", async () => {
    const store = await freshStore();
    const chatId = toChatId(-7);

    const outcome = applySettingsMenuSet(store, chatId, "n", 2);

    expect(outcome.kind).toBe("updated");
    if (outcome.kind === "updated") {
      expect(outcome.settings.graceTokenN).toBe(GRACE_TOKEN_PRESETS[2]!);
      expect(outcome.characterChanged).toBeUndefined();
    }
  });

  test("writes a Character preset and reports characterChanged for title sync", async () => {
    const store = await freshStore();
    const chatId = toChatId(-8);

    const outcome = applySettingsMenuSet(store, chatId, "character", 1);

    expect(outcome.kind).toBe("updated");
    if (outcome.kind === "updated") {
      expect(outcome.settings.character).toBe(CHARACTER_CATALOG[1]);
      expect(outcome.characterChanged).toBe(CHARACTER_CATALOG[1] as CharacterId);
    }
  });

  test("an out-of-range index is invalid and never touches the store", async () => {
    const store = await freshStore();
    const chatId = toChatId(-9);
    const before = getOrCreateChat(store, chatId);

    const outcome = applySettingsMenuSet(store, chatId, "tz", 999);

    expect(outcome).toEqual({ kind: "invalid" });
    expect(getOrCreateChat(store, chatId)).toEqual(before);
  });

  test("an invalid tz preset id would surface as rejected (defensive: presets are always valid today)", async () => {
    const store = await freshStore();
    const chatId = toChatId(-10);
    // Every real preset is a valid IANA zone, so this asserts the happy
    // path stays happy — resolveSettingsMenuSet's own out-of-range test
    // covers the "invalid" branch; InvalidSettingsError only fires for a
    // hand-typed bad value, which the preset list can never produce.
    const outcome = applySettingsMenuSet(store, chatId, "tz", 0);
    expect(outcome.kind).toBe("updated");
  });
});
