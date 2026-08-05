/**
 * Reminder voice + askWithOptions defaults (T56). See
 * .scratch/agent/issues/07-reminder-voice-askwithoptions-defaults.md.
 */
import { describe, expect, test } from "bun:test";
import { REMINDER_DEFAULT_OPTIONS } from "./askwithoptions.ts";
import { setCharacter } from "./character.ts";
import { SessionHub } from "./session.ts";
import {
  buildReminderTurnInput,
  buildTurnInstructions,
  REMINDER_FALLBACK_TEXT,
  reminderDefaultOptions,
  reminderFallbackTurn,
  runTurn,
  type SessionTurnAgent,
} from "./sessionturn.ts";
import {
  CHECK_IN_POLICY,
  DAY_RESOLUTION_POLICY,
  DAY_SUMMARY_POLICY,
  MEMBER_GENDER_POLICY,
  PROGRESS_POLICY,
  RECALL_POLICY,
  REMINDER_VOICE_POLICY,
  SILENCE_POLICY,
  TOOL_AUTHORITY_POLICY,
  VOICING_POLICY,
  buildTurnPolicy,
} from "./turnpolicy.ts";
import { useMigratedStore } from "./test-helpers.ts";

const reminderEvent = {
  kind: "reminder",
  chatId: "chat-1",
  text: buildReminderTurnInput("2026-03-02"),
} as const;

describe("T56.2 — default labels come from core constants", () => {
  test("Красавчик / Оступился, validated through createAskWithOptions", () => {
    const request = reminderDefaultOptions();
    expect(request.options.map((option) => option.label)).toEqual([
      "Красавчик",
      "Оступился",
    ]);
    expect(request.options.map((option) => option.id)).toEqual([
      "sober",
      "slip",
    ]);
    expect(request).toMatchObject({ allowSkip: false, allowReject: false });
    // Same source as the labels the button path decodes — no second list.
    expect(request.options).toEqual([...REMINDER_DEFAULT_OPTIONS]);
  });
});

describe("T56.1/T56.5 — a Reminder turn always carries both default options", () => {
  test("agent supplied no options: the turn attaches the defaults", async () => {
    const createAgent = (): SessionTurnAgent => ({
      async generate() {
        return { text: "Как день? Отмечаемся." };
      },
    });

    const result = await runTurn(
      { hub: new SessionHub(), createAgent },
      reminderEvent,
    );

    expect(result.text).toBe("Как день? Отмечаемся.");
    expect(result.askWithOptions?.options.map((o) => o.label)).toEqual([
      "Красавчик",
      "Оступился",
    ]);
  });

  test("agent supplied its own special chrome: that is what comes out", async () => {
    const special = {
      options: [{ id: "sober", label: "Держался" }],
      allowSkip: true,
      allowReject: false,
    } as const;
    const createAgent = (): SessionTurnAgent => ({
      async generate() {
        return { text: "Особый повод.", askWithOptions: special };
      },
    });

    const result = await runTurn(
      { hub: new SessionHub(), createAgent },
      reminderEvent,
    );

    expect(result.askWithOptions).toEqual(special);
  });

  test("a message turn gets no options attached", async () => {
    const createAgent = (): SessionTurnAgent => ({
      async generate() {
        return { text: "ок" };
      },
    });

    const result = await runTurn(
      { hub: new SessionHub(), createAgent },
      { kind: "message", chatId: "chat-1", memberId: "member-1", text: "привет" },
    );

    expect(result.askWithOptions).toBeUndefined();
  });

  test("the fallback turn (no model configured) is a full Reminder too", () => {
    const turn = reminderFallbackTurn();
    expect(turn.text).toBe(REMINDER_FALLBACK_TEXT);
    expect(turn.askWithOptions?.options).toHaveLength(2);
  });

  test("the turn input names the Day and asks for Reminder copy", () => {
    expect(buildReminderTurnInput("2026-03-02")).toContain("2026-03-02");
    expect(buildReminderTurnInput("2026-03-02")).toContain("Напоминание");
  });
});

describe("T56.3/T56.4 — Reminder voice policy", () => {
  test("prefers the default chrome and treats custom labels as rare", () => {
    expect(REMINDER_VOICE_POLICY).toContain("Красавчик / Оступился");
    expect(REMINDER_VOICE_POLICY).toContain("редкое исключение");
    expect(REMINDER_VOICE_POLICY).toContain(
      "оставляй кнопки по умолчанию",
    );
  });

  test("T56.4 — no Antistreak lead and no shaming yesterday's silence", () => {
    expect(REMINDER_VOICE_POLICY).toContain("не начинай с Антистрика");
    expect(REMINDER_VOICE_POLICY).toContain("не упрекаешь");
  });

  test("keeps the copy short and human, not a notification", () => {
    expect(REMINDER_VOICE_POLICY).toContain("Одна-две коротких живых фразы");
  });
});

describe("T56.3 — policy set per turn kind", () => {
  const { freshStore } = useMigratedStore("reminderturn");

  test("a reminder turn swaps Check-in dialogue rules for Reminder voice", () => {
    expect(buildTurnPolicy("reminder")).toEqual([
      TOOL_AUTHORITY_POLICY,
      MEMBER_GENDER_POLICY,
      REMINDER_VOICE_POLICY,
    ]);
  });

  // T72 added SILENCE_POLICY here: the inbound path wakes a turn on every
  // group message, so a conversational turn has to be told that saying
  // nothing is an option. A scheduler turn never gets it — see below.
  // T74.3 — MEMBER_GENDER_POLICY sits with the conflict rule on every kind.
  test("a conversational turn keeps Day resolution + Check-in + Progress, without Reminder voice", () => {
    expect(buildTurnPolicy("message")).toEqual([
      TOOL_AUTHORITY_POLICY,
      MEMBER_GENDER_POLICY,
      SILENCE_POLICY,
      DAY_RESOLUTION_POLICY,
      CHECK_IN_POLICY,
      PROGRESS_POLICY,
      RECALL_POLICY,
      VOICING_POLICY,
    ]);
  });

  test("a deadline turn gets Day Summary rules, never the Check-in ones", () => {
    expect(buildTurnPolicy("deadline")).toEqual([
      TOOL_AUTHORITY_POLICY,
      MEMBER_GENDER_POLICY,
      DAY_SUMMARY_POLICY,
    ]);
  });

  test("T56.4 — the Reminder turn is told to write nothing", () => {
    expect(REMINDER_VOICE_POLICY).toContain("ничего не записываешь и не исправляешь");
  });

  test("the Reminder turn's instructions still carry the face and the conflict rule", async () => {
    const store = await freshStore();
    setCharacter(store, "chat-1", "hestia");

    const instructions = buildTurnInstructions(store, reminderEvent);

    expect(instructions).toContain("Гестия");
    expect(instructions).toContain(TOOL_AUTHORITY_POLICY);
    expect(instructions).toContain(REMINDER_VOICE_POLICY);
    expect(instructions).not.toContain(CHECK_IN_POLICY);
  });
});
