import { describe, expect, test } from "bun:test";
import {
  CaptionTooLongError,
  createAskWithOptions,
  REMINDER_DEFAULT_OPTIONS,
  REMINDER_SLIP_OPTION_ID,
  REMINDER_SOBER_OPTION_ID,
  type AskWithOptionsRequest,
} from "@sobri/core";
import {
  clearInlineKeyboard,
  decodeAskWithOptionsCallback,
  toInlineKeyboard,
  type InlineKeyboardRow,
} from "./askwithoptions.ts";

function buttonCallbackData(row: InlineKeyboardRow | undefined): string {
  const button = row?.[0] as { callback_data?: string } | undefined;
  return button?.callback_data ?? "";
}

describe("T34.1/T34.5 — toInlineKeyboard", () => {
  test("Reminder defaults render as buttons with round-trippable callback_data", () => {
    const request = createAskWithOptions(REMINDER_DEFAULT_OPTIONS);
    const keyboard = toInlineKeyboard(request);

    expect(keyboard.inline_keyboard).toHaveLength(2);
    const [soberRow, slipRow] = keyboard.inline_keyboard;
    expect(soberRow?.[0]?.text).toBe("Красавчик");
    expect(slipRow?.[0]?.text).toBe("Оступился");

    expect(decodeAskWithOptionsCallback(buttonCallbackData(soberRow))).toEqual({
      kind: "option",
      optionId: REMINDER_SOBER_OPTION_ID,
    });
    expect(decodeAskWithOptionsCallback(buttonCallbackData(slipRow))).toEqual({
      kind: "option",
      optionId: REMINDER_SLIP_OPTION_ID,
    });
  });

  test("adds skip/reject buttons when allowed", () => {
    const request = createAskWithOptions([{ id: "a", label: "A" }], {
      allowSkip: true,
      allowReject: true,
    });
    const keyboard = toInlineKeyboard(request);

    expect(keyboard.inline_keyboard).toHaveLength(3);
    const skipData = buttonCallbackData(keyboard.inline_keyboard[1]);
    const rejectData = buttonCallbackData(keyboard.inline_keyboard[2]);
    expect(decodeAskWithOptionsCallback(skipData)).toEqual({
      kind: "skip",
    });
    expect(decodeAskWithOptionsCallback(rejectData)).toEqual({
      kind: "reject",
    });
  });

  test("over-long label is blocked, not truncated (defense in depth)", () => {
    // Bypasses core's createAskWithOptions on purpose — core's own doc
    // comment notes the request type doesn't enforce this at runtime.
    const request: AskWithOptionsRequest = {
      options: [{ id: "x", label: "x".repeat(65) }],
      allowSkip: false,
      allowReject: false,
    };
    expect(() => toInlineKeyboard(request)).toThrow(CaptionTooLongError);
  });
});

describe("T34.3 — decodeAskWithOptionsCallback", () => {
  test("unrelated callback_data decodes to undefined", () => {
    expect(decodeAskWithOptionsCallback("settings:reminder")).toBeUndefined();
    expect(decodeAskWithOptionsCallback("")).toBeUndefined();
  });
});

describe("T34.4 — clearInlineKeyboard", () => {
  test("edits reply_markup to an empty inline keyboard", async () => {
    const calls: unknown[][] = [];
    const sender = {
      async editMessageReplyMarkup(chatId: number | string, messageId: number, other?: Record<string, unknown>) {
        calls.push([chatId, messageId, other]);
        return true;
      },
    };
    await clearInlineKeyboard(sender, 1, 42);
    expect(calls[0]).toEqual([
      1,
      42,
      { reply_markup: { inline_keyboard: [] } },
    ]);
  });
});
